/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSPs from other tools imported and run (docs/proposals/ssp.md, stages 1 and 2), with the real engine:
//
//   1. OMSimulator's TwoFmus (tests/fixtures/ssp/omsimulator): Dahlquist feeding Feedthrough, a parameter set, the system's output
//      y. Imported as the app imports it (src/sspImport.mjs), run for the default experiment's 3 s at the step Dahlquist's fixed
//      internal step gives (0.1 s), and compared with OMSimulator's reference.csv:
//      - Source.x at every time, to 1e-11 relative.
//      - Pass's output and the port y at time t against OMSimulator's at t − 0.1 s (Konjugate's Jacobi coupling).
//   2. OMSimulator's Nested (tests/fixtures/ssp/omsimulator/Nested): Dahlquist (Source, k = 2, x in m) feeding nested system Sub
//      (connectors u and y in mm) holding Feedthrough (Pass), connected out to top-level y (in mm). OMSimulator 3.0 did NOT apply
//      the m → mm (× 1000) conversion and left top-level y at 0 throughout (see tests/fixtures/ssp/omsimulator/README.md).
//      Konjugate applies the conversion on the setting edge Source.x → Sub.u (1000 · sourceX) and connects Sub.y → y:
//      - Source.x matches OMSimulator's Source.x at every time.
//      - Sub.u equals 1000 × Source.x(t) for t ≥ 0.1 s.
//      - Sub.Pass.Float64_continuous_output and Sub.y equal 1000 × OMSimulator's Pass.Float64_continuous_output(t − 0.1 s) for
//        t ≥ 0.2 s (one Jacobi step into Pass, times 1000 for the m → mm conversion OMSimulator did not apply).
//      - Top-level y equals Sub.y(t − 0.1 s) for t ≥ 0.3 s (one step across the once-per-step root port update), whereas
//        OMSimulator's reference.csv leaves y at 0.
//   3. Connection transformations through the real engine:
//      - Linear transformation on an FMU input binding (factor 2, offset −1).
//      - Unit conversion composed with LinearTransformation per SSP 2.0.1 §5.3.2 (m → mm first, then factor 0.5, offset 10 =
//        500 · x + 10).
//      - Transformed setting edge onto a root port (factor 1000 for m → mm).
//      - Integer mapping transformation on an FMU input binding (1 → 10, 2 → 20), and a missing map entry failing at run time,
//        naming the input and FMU.
//
// FMPy's controlled drivetrain, which needs a download and runs another vendor's binaries, is tests/engine/sspFmpyDrivetrain.mjs.
//
//   node tests/engine/sspImport.mjs [path/to/konjugateEngine]

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { readPackageSsd, readSspArchive, writeSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem, resolveUnitConversion } from '../../src/sspImport.mjs';
import { zipSync, strToU8 } from 'fflate';
import { replaceInstanceWithFmu } from '../../src/fmuReplacement.mjs';
import { parseOutputStartValues } from '../../src/fmiModelDescription.mjs';
import { libraryPreparer, omSimulatorPackage, omSimulatorReference, root } from '../sspFixtures.mjs';

const relativeTolerance = 1e-11;

async function run(document, directory, what) {
    const configuration = document.runConfigurations[0];
    const outcome = await runWithEngine(JSON.stringify(document),
        { targetTime: configuration.targetTime, globalTimeStep: configuration.globalTimeStep, outputInterval: configuration.outputInterval, pacing: { mode: 'fastest' } },
        { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

const close = (actual, expected) => Math.abs(actual - expected) <= relativeTolerance * Math.max(1, Math.abs(expected));

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspImport-'));
try {
    // ---- 1. OMSimulator's two FMUs ------------------------------------------------------------------------------------------
    const { bytes } = await omSimulatorPackage('TwoFmus');
    const { document } = await importSspSystem(readSspArchive(bytes, { fileName: 'omsTwoFmus.ssp' }), { prepareFmu: libraryPreparer(directory) });
    assert.equal(document.runConfigurations[0].globalTimeStep, 0.1);
    const samples = await run(document, directory, 'OMSimulator TwoFmus');
    const reference = await omSimulatorReference('TwoFmus');
    const column = (name) => reference.columns.indexOf(`TwoFmus.TwoFmus.${name}`);
    const at = (time) => reference.rows.find((row) => Math.abs(row[0] - time) < 1e-9);
    const node = (name) => document.nodes.find((candidate) => candidate.name === name);
    const sourceX = node('Source').implementation.outputs.find((output) => output.key === 'x').stateId;
    const passY = node('Pass').implementation.outputs.find((output) => output.key === 'float64ContinuousOutput').stateId;
    const portY = node('y').states[0].id;
    assert.equal(samples.length, 31, `Konjugate's run has ${samples.length} samples, not 31.`);
    let compared = 0;
    for (const [index, sample] of samples.entries()) {
        const value = (id) => sample.states.find((state) => state.stateId === id).value;
        const row = at(sample.time);
        assert.ok(row, `OMSimulator has no row at ${sample.time}`);
        assert.ok(close(value(sourceX), row[column('Source.x')]), `Source.x at ${sample.time}: Konjugate ${value(sourceX)}, OMSimulator ${row[column('Source.x')]}`);
        compared += 1;
        if (index === 0) continue;
        const before = at(samples[index - 1].time);
        assert.ok(close(value(passY), before[column('Pass.Float64_continuous_output')]), `Pass at ${sample.time}: Konjugate ${value(passY)}, OMSimulator's a step earlier ${before[column('Pass.Float64_continuous_output')]}`);
        assert.ok(close(value(portY), before[column('y')]), `y at ${sample.time}: Konjugate ${value(portY)}, OMSimulator's a step earlier ${before[column('y')]}`);
        compared += 2;
    }
    console.log(`✓ OMSimulator's TwoFmus imported and run: ${compared} values equal OMSimulator's to ${relativeTolerance} relative (Pass and y one step later, Konjugate's Jacobi coupling).`);

    // ---- 2. OMSimulator's Nested (accounting explicitly for OMSimulator not applying m → mm and leaving y at 0) -------------
    const nestedPkg = await omSimulatorPackage('Nested');
    const nestedArchive = readSspArchive(nestedPkg.bytes, { fileName: 'omsNested.ssp' });
    const nestedSsd = readPackageSsd(nestedArchive);
    const ssdConv = resolveUnitConversion('m', 'mm', nestedSsd.units);
    assert.ok(ssdConv, 'Nested SSD defines the m → mm unit conversion');
    const nested = await importSspSystem(nestedArchive, { prepareFmu: libraryPreparer(directory) });
    assert.deepEqual(nested.report.unitConversions, [{ name: 'Source.x → Sub.u', from: 'm', to: 'mm', factor: ssdConv.factor, offset: ssdConv.offset }]);
    const nestedSamples = await run(nested.document, directory, 'OMSimulator Nested');
    const nestedRef = await omSimulatorReference('Nested');
    const nCol = (name) => nestedRef.columns.indexOf(`Nested.Nested.${name}`);
    const nAt = (time) => nestedRef.rows.find((row) => Math.abs(row[0] - time) < 1e-9);
    const nNode = (name) => nested.document.nodes.find((candidate) => candidate.name === name);
    const nSourceX = nNode('Source').implementation.outputs.find((output) => output.key === 'x').stateId;
    const nSubU = nNode('u').states[0].id;
    const nPassY = nNode('Pass').implementation.outputs.find((output) => output.key === 'float64ContinuousOutput').stateId;
    const nSubY = nested.document.nodes.find((candidate) => candidate.name === 'y' && candidate.subsystemId != null).states[0].id;
    const nRootY = nested.document.nodes.find((candidate) => candidate.name === 'y' && candidate.subsystemId == null).states[0].id;
    assert.equal(nestedSamples.length, 21, `Konjugate's Nested run has ${nestedSamples.length} samples, not 21.`);
    let nestedCompared = 0;
    for (const [index, sample] of nestedSamples.entries()) {
        const value = (id) => sample.states.find((state) => state.stateId === id).value;
        const row = nAt(sample.time);
        assert.ok(row, `OMSimulator Nested has no row at ${sample.time}`);
        assert.ok(close(value(nSourceX), row[nCol('Source.x')]), `Nested Source.x at ${sample.time}: Konjugate ${value(nSourceX)}, OMSimulator ${row[nCol('Source.x')]}`);
        assert.equal(row[nCol('y')], 0, 'OMSimulator Nested reference.csv leaves top-level y at 0');
        nestedCompared += 1;
        if (index >= 1) {
            const expectedU = ssdConv.factor * row[nCol('Source.x')] + ssdConv.offset;
            assert.ok(close(value(nSubU), expectedU), `Nested Sub.u at ${sample.time}: expected ${expectedU}, got ${value(nSubU)}`);
            nestedCompared += 1;
        }
        if (index >= 2) {
            const before = nAt(nestedSamples[index - 1].time);
            const expectedMm = ssdConv.factor * before[nCol('Sub.Pass.Float64_continuous_output')] + ssdConv.offset;
            assert.ok(close(value(nPassY), expectedMm), `Nested Pass.y at ${sample.time}: expected SSD-converted OMS(t-0.1) = ${expectedMm}, got ${value(nPassY)}`);
            assert.ok(close(value(nSubY), expectedMm), `Nested Sub.y at ${sample.time}: expected ${expectedMm}, got ${value(nSubY)}`);
            nestedCompared += 2;
        }
        if (index >= 3) {
            const prevSubY = nestedSamples[index - 1].states.find((state) => state.stateId === nSubY).value;
            assert.ok(close(value(nRootY), prevSubY), `Nested top-level y at ${sample.time}: expected Sub.y(t-0.1) = ${prevSubY}, got ${value(nRootY)}`);
            nestedCompared += 1;
        }
    }
    console.log(`✓ OMSimulator's Nested imported and run: ${nestedCompared} values match reference.csv with SSD m → mm (× ${ssdConv.factor}) and top-level y carry-out explicitly accounted for.`);

    // ---- 3. Connection transforms (linear, unit + linear composition, setting edge, integer map, map miss) -----------------
    const dahlquistBytes = new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu')));
    const feedthroughBytes = new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')));
    const transformSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Transforms">
  <ssd:System name="Transforms">
    <ssd:Connectors>
      <ssd:Connector name="yMm" kind="output"><ssc:Float64 unit="mm"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Source" source="resources/Dahlquist.fmu">
        <ssd:Connectors>
          <ssd:Connector name="x" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
          <ssd:Connector name="k" kind="parameter"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Float64 value="0.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Linear" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64 unit="mm"/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Int32_input"><ssv:Int32 value="1"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Source" startConnector="x" endElement="Linear" endConnector="Float64_continuous_input">
        <ssc:LinearTransformation factor="0.5" offset="10"/>
      </ssd:Connection>
      <ssd:Connection startElement="Driver" startConnector="Int32_output" endElement="Linear" endConnector="Int32_input">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Linear" startConnector="Float64_continuous_output" endConnector="yMm"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:Units>
    <ssc:Unit name="m"><ssc:BaseUnit m="1"/></ssc:Unit>
    <ssc:Unit name="mm"><ssc:BaseUnit m="1" factor="0.001"/></ssc:Unit>
  </ssd:Units>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.5"/>
</ssd:SystemStructureDescription>`;
    const tPkg = readSspArchive(writeSspArchive({
        'SystemStructure.ssd': transformSsd,
        'resources/Dahlquist.fmu': dahlquistBytes,
        'resources/Feedthrough.fmu': feedthroughBytes
    }), { fileName: 'transforms.ssp' });
    const tImported = await importSspSystem(tPkg, { prepareFmu: libraryPreparer(directory) });
    assert.ok(tImported.document.requires.includes('bindingTransforms'));
    const tSamples = await run(tImported.document, directory, 'SSP transforms');
    const tNode = (name) => tImported.document.nodes.find((candidate) => candidate.name === name);
    const tSourceX = tNode('Source').implementation.outputs.find((o) => o.key === 'x').stateId;
    const tLinearY = tNode('Linear').implementation.outputs.find((o) => o.key === 'float64ContinuousOutput').stateId;
    const tLinearI = tNode('Linear').implementation.outputs.find((o) => o.key === 'int32Output').stateId;
    const tPortY = tNode('yMm').states[0].id;
    // At t = 0, Source.x = 1 → (1000 * 1) * 0.5 + 10 = 510; Linear.Int32_output = 10 (from Driver's 1).
    const tSample0 = tSamples[0];
    assert.ok(close(tSample0.states.find((s) => s.stateId === tLinearY).value, 510), 'initial linear + unit conversion transform');
    assert.equal(tSample0.states.find((s) => s.stateId === tLinearI).value, 10, 'initial integer map transform 1 → 10');
    // At t = 0.2, yMm = 1000 * Linear.y(t = 0.2) (transformed setting edge).
    const tSample2 = tSamples[2];
    const prevSourceX = tSamples[1].states.find((s) => s.stateId === tSourceX).value;
    const expectedLinearY = 500 * prevSourceX + 10;
    assert.ok(close(tSample2.states.find((s) => s.stateId === tLinearY).value, expectedLinearY));
    assert.ok(close(tSample2.states.find((s) => s.stateId === tPortY).value, 1000 * expectedLinearY), 'transformed setting edge m → mm');
    console.log('✓ Connection transforms (unit + linear §5.3.2, integer map, transformed setting edge) ran with exact transformed numbers.');

    // Missing map entry fails at run time, naming the input and FMU.
    const missDoc = structuredClone(tImported.document);
    const driver = missDoc.nodes.find((candidate) => candidate.name === 'Driver');
    driver.implementation.bindings.find((b) => b.key === 'int32Input').value = 99;
    await assert.rejects(
        () => runWithEngine(JSON.stringify(missDoc),
            { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, pacing: { mode: 'fastest' } },
            { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] }),
        /No mapping entry for value 99 on input 'Int32_input' of FMU 'Feedthrough'/
    );
    console.log('✓ Missing map entry failed at run time, naming the input and FMU.');

    // ---- 4. Integer-map setting edge (hit, rounding of 0.9999999 → 1 → 10, and miss failure) + FMU wrapper rounding --------
    const mapEdgeSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="MapEdge">
  <ssd:System name="MapEdge">
    <ssd:Connectors>
      <ssd:Connector name="mappedOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="0.9999999"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Sink" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Int32_input" kind="input"><ssc:Int32/></ssd:Connector>
          <ssd:Connector name="Int32_output" kind="output"><ssc:Int32/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endConnector="mappedOut">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endElement="Sink" endConnector="Int32_input">
        <ssc:IntegerMappingTransformation>
          <ssc:MapEntry source="1" target="10"/>
          <ssc:MapEntry source="2" target="20"/>
        </ssc:IntegerMappingTransformation>
      </ssd:Connection>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;
    const mPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': mapEdgeSsd, 'resources/Feedthrough.fmu': feedthroughBytes }), { fileName: 'mapEdge.ssp' });
    const mImported = await importSspSystem(mPkg, { prepareFmu: libraryPreparer(directory) });
    const mSamples = await run(mImported.document, directory, 'Integer-map setting edge');
    const mPort = mImported.document.nodes.find((candidate) => candidate.name === 'mappedOut').states[0].id;
    const mSinkOut = mImported.document.nodes.find((candidate) => candidate.name === 'Sink').implementation.outputs.find((o) => o.key === 'int32Output').stateId;
    assert.equal(mSamples.at(-1).states.find((s) => s.stateId === mPort).value, 10, 'setting edge rounded 0.9999999 → 1 → 10');
    assert.equal(mSamples.at(-1).states.find((s) => s.stateId === mSinkOut).value, 10, 'FMU wrapper rounded 0.9999999 → 1 → 10');
    console.log('✓ Integer-map setting edge and FMU wrapper both rounded 0.9999999 to 1 and mapped to 10.');

    // Setting edge miss fails the run (0/0 produces NaN, rejected by the engine as not a finite number).
    const mMissEdgeDoc = structuredClone(mImported.document);
    const mDriver = mMissEdgeDoc.nodes.find((candidate) => candidate.name === 'Driver');
    mDriver.implementation.bindings.find((b) => b.key === 'float64ContinuousInput').value = 99;
    // Remove the FMU wrapper connection to Sink so the setting edge itself is what fails the run.
    mMissEdgeDoc.nodes.find((candidate) => candidate.name === 'Sink').implementation.bindings = [];
    await assert.rejects(
        () => runWithEngine(JSON.stringify(mMissEdgeDoc),
            { targetTime: 0.2, globalTimeStep: 0.1, outputInterval: 0.1, pacing: { mode: 'fastest' } },
            { applicationPath: root, resourcesPath: '', packaged: false, fmuDirectory: directory, disabledFmuKeys: [] }),
        /not a finite number/i
    );
    console.log('✓ Integer-map setting edge miss failed the run (not a finite number).');

    // ---- 5. Placeholder (abstract component holding 0) then replaced with Feedthrough.fmu ---------------------------------
    const placeholderSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="PlaceholderRun">
  <ssd:System name="PlaceholderRun">
    <ssd:Connectors>
      <ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="4.25"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Stage">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Float64_continuous_output" endElement="Stage" endConnector="Float64_continuous_input"/>
      <ssd:Connection startElement="Stage" startConnector="Float64_continuous_output" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;
    const phPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': placeholderSsd, 'resources/Feedthrough.fmu': feedthroughBytes }), { fileName: 'placeholder.ssp' });
    const phImported = await importSspSystem(phPkg, { prepareFmu: libraryPreparer(directory) });
    const phSamples = await run(phImported.document, directory, 'Placeholder run');
    const phPortY = phImported.document.nodes.find((candidate) => candidate.name === 'y').states[0].id;
    assert.ok(phSamples.every((sample) => sample.states.find((s) => s.stateId === phPortY).value === 0), 'abstract placeholder output holds 0');
    // Replace the placeholder with Feedthrough.fmu and verify the signal flows through!
    const feedthroughPrepared = await libraryPreparer(directory)(feedthroughBytes, { element: 'Stage', path: 'resources/Feedthrough.fmu' });
    const stageSub = phImported.document.subsystems.find((sub) => sub.name === 'Stage');
    const replaced = replaceInstanceWithFmu(phImported.document, stageSub.id, {
        fmuPorts: feedthroughPrepared.ports, guid: feedthroughPrepared.guid, version: feedthroughPrepared.version
    });
    const replacedSamples = await run(replaced.document, directory, 'Replaced placeholder run');
    const repPortY = replaced.document.nodes.find((candidate) => candidate.name === 'y').states[0].id;
    assert.equal(replacedSamples.at(-1).states.find((s) => s.stateId === repPortY).value, 4.25, 'replaced FMU passes 4.25 through to y');
    console.log('✓ Placeholder held output at 0, then Replace with its FMU passed 4.25 through to y.');

    // ---- 6. Signal dictionary (outer system owns Bus, nested system reads it) + Enumeration mapping -----------------------
    const dictSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="DictRun">
  <ssd:System name="DictRun">
    <ssd:Connectors>
      <ssd:Connector name="busOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Producer" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="6.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:SignalDictionaryReference name="Writer" dictionary="Bus">
        <ssd:Connectors><ssd:Connector name="val" kind="input"><ssc:Float64/></ssd:Connector></ssd:Connectors>
      </ssd:SignalDictionaryReference>
      <ssd:System name="Sub">
        <ssd:Connectors><ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:SignalDictionaryReference name="Reader" dictionary="Bus">
            <ssd:Connectors><ssd:Connector name="val" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
          </ssd:SignalDictionaryReference>
          <ssd:Component name="Consumer" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="Reader" startConnector="val" endElement="Consumer" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="Consumer" startConnector="Float64_continuous_output" endConnector="out"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Producer" startConnector="Float64_continuous_output" endElement="Writer" endConnector="val"/>
      <ssd:Connection startElement="Sub" startConnector="out" endConnector="busOut"/>
    </ssd:Connections>
    <ssd:SignalDictionaries>
      <ssd:SignalDictionary name="Bus">
        <ssb:SignalDictionary version="2.0">
          <ssb:DictionaryEntry name="val"><ssc:Float64/></ssb:DictionaryEntry>
        </ssb:SignalDictionary>
      </ssd:SignalDictionary>
    </ssd:SignalDictionaries>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.5"/>
</ssd:SystemStructureDescription>`;
    const dPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': dictSsd, 'resources/Feedthrough.fmu': feedthroughBytes }), { fileName: 'dictRun.ssp' });
    const dImported = await importSspSystem(dPkg, { prepareFmu: libraryPreparer(directory) });
    const dSamples = await run(dImported.document, directory, 'Signal dictionary run');
    const busNode = dImported.document.nodes.find((candidate) => candidate.name === 'Bus');
    const busValState = busNode.states.find((state) => state.name === 'val');
    assert.equal(busValState.sspSignalDictionary, 'Bus');
    const dPortOut = dImported.document.nodes.find((candidate) => candidate.name === 'busOut').states[0].id;
    assert.equal(dSamples.at(-1).states.find((s) => s.stateId === busValState.id).value, 6.5, 'dictionary entry state holds 6.5');
    assert.equal(dSamples.at(-1).states.find((s) => s.stateId === dPortOut).value, 6.5, 'nested system read 6.5 from outer dictionary and sent it to busOut');
    console.log('✓ Signal dictionary with nested-system reference ran with exact value 6.5.');

    // ---- 7. Enumeration parameter + EnumerationMappingTransformation connection -------------------------------------------
    const enumSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="EnumRun">
  <ssd:System name="EnumRun">
    <ssd:Connectors>
      <ssd:Connector name="driverOut" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
      <ssd:Connector name="sinkOut" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Driver" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Enumeration_input" kind="input"><ssc:Enumeration name="Option"/></ssd:Connector>
          <ssd:Connector name="Enumeration_output" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Enumeration_input"><ssv:Enumeration value="Option 2" name="Option"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="Sink" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Enumeration_input" kind="input"><ssc:Enumeration name="Option"/></ssd:Connector>
          <ssd:Connector name="Enumeration_output" kind="output"><ssc:Enumeration name="Option"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Driver" startConnector="Enumeration_output" endConnector="driverOut"/>
      <ssd:Connection startElement="Driver" startConnector="Enumeration_output" endElement="Sink" endConnector="Enumeration_input">
        <ssc:EnumerationMappingTransformation>
          <ssc:MapEntry source="Option 1" target="Option 2"/>
          <ssc:MapEntry source="Option 2" target="Option 1"/>
        </ssc:EnumerationMappingTransformation>
      </ssd:Connection>
      <ssd:Connection startElement="Sink" startConnector="Enumeration_output" endConnector="sinkOut"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:Enumerations>
    <ssc:Enumeration name="Option">
      <ssc:Item name="Option 1" value="1"/>
      <ssc:Item name="Option 2" value="2"/>
    </ssc:Enumeration>
  </ssd:Enumerations>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.4"/>
</ssd:SystemStructureDescription>`;
    const ePkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': enumSsd, 'resources/Feedthrough.fmu': feedthroughBytes }), { fileName: 'enumRun.ssp' });
    const eImported = await importSspSystem(ePkg, { prepareFmu: libraryPreparer(directory) });
    assert.deepEqual(eImported.report.notBroughtIn, []);
    const eSamples = await run(eImported.document, directory, 'Enumeration parameter and mapping run');
    const eDriverOut = eImported.document.nodes.find((candidate) => candidate.name === 'driverOut').states[0].id;
    const eSinkOut = eImported.document.nodes.find((candidate) => candidate.name === 'sinkOut').states[0].id;
    assert.equal(eSamples.at(-1).states.find((s) => s.stateId === eDriverOut).value, 2, 'Enumeration parameter Option 2 resolved to 2');
    assert.equal(eSamples.at(-1).states.find((s) => s.stateId === eSinkOut).value, 1, 'EnumerationMappingTransformation Option 2 → Option 1 resolved to 1');
    console.log('✓ Enumeration parameter (Option 2 → 2) and EnumerationMappingTransformation (Option 2 → Option 1 → 1) ran with exact values.');

    // ---- 8. ME-only FMU placeholder holding its modelDescription.xml output start value (2.75) ----------------------------
    const meModelDesc = `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="MeOnly" guid="me-only-guid">
  <ModelExchange modelIdentifier="MeOnly"/>
  <ModelVariables>
    <ScalarVariable name="out" valueReference="1" causality="output" variability="continuous" initial="exact">
      <Real start="2.75"/>
    </ScalarVariable>
  </ModelVariables>
  <ModelStructure><Outputs><Unknown index="1"/></Outputs></ModelStructure>
</fmiModelDescription>`;
    const meFmuBytes = zipSync({ 'modelDescription.xml': strToU8(meModelDesc) });
    const meSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="MeOnlyRun">
  <ssd:System name="MeOnlyRun">
    <ssd:Connectors><ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Plant" source="resources/MeOnly.fmu">
        <ssd:Connectors><ssd:Connector name="out" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Plant" startConnector="out" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.3"/>
</ssd:SystemStructureDescription>`;
    const mePkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': meSsd, 'resources/MeOnly.fmu': meFmuBytes }), { fileName: 'meOnly.ssp' });
    const meImported = await importSspSystem(mePkg, {
        prepareFmu: async (bytes, info) => {
            if (info.path === 'resources/MeOnly.fmu') {
                return { refused: { reason: 'modelExchangeOnly', detail: 'Model Exchange only', starts: parseOutputStartValues(meModelDesc) } };
            }
            return libraryPreparer(directory)(bytes, info);
        }
    });
    assert.equal(meImported.report.notBroughtIn.find((item) => item.name === 'Plant')?.kind, 'placeholder');
    const meSamples = await run(meImported.document, directory, 'ME-only placeholder run');
    const mePlantOut = meImported.document.nodes.find((candidate) => candidate.name === 'out' && candidate.subsystemId != null).states[0].id;
    const meY = meImported.document.nodes.find((candidate) => candidate.name === 'y').states[0].id;
    assert.ok(meSamples.every((sample) => sample.states.find((s) => s.stateId === mePlantOut).value === 2.75), 'ME-only placeholder output holds start value 2.75 at every sample');
    assert.equal(meSamples.at(-1).states.find((s) => s.stateId === meY).value, 2.75, 'top-level y receives 2.75 from ME-only placeholder');
    console.log('✓ ME-only placeholder held output at its modelDescription.xml start value (2.75).');

    // ---- 9. Cross-level dictionary inout reference (Finding 1) ------------------------------------------------------------
    // Root owns Bus.shared. Root writes 8.5 into Bus.shared. Nested system Sub has an inout SignalDictionaryReference reading
    // Bus.shared into InnerRead (passing through to Sub.subOut), AND writing 3.25 into Bus.reply (also inout), which Root reads.
    // RootWriter writes 8.5 into Bus.down at the root, which InnerDown reads inside Sub (out through Sub.seenDown to downOut):
    // root writes and nested reads, with a value of its own.
    const inoutSsd = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="InoutDictRun">
  <ssd:System name="InoutDictRun">
    <ssd:Connectors>
      <ssd:Connector name="rootOut" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="subOut" kind="output"><ssc:Float64/></ssd:Connector>
      <ssd:Connector name="downOut" kind="output"><ssc:Float64/></ssd:Connector>
    </ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="RootWriter" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
        <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="8.5"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
      </ssd:Component>
      <ssd:Component name="RootReader" source="resources/Feedthrough.fmu">
        <ssd:Connectors>
          <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:SignalDictionaryReference name="RootBus" dictionary="Bus">
        <ssd:Connectors>
          <ssd:Connector name="shared" kind="inout"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="down" kind="inout"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:SignalDictionaryReference>
      <ssd:System name="Sub">
        <ssd:Connectors><ssd:Connector name="seen" kind="output"><ssc:Float64/></ssd:Connector><ssd:Connector name="seenDown" kind="output"><ssc:Float64/></ssd:Connector></ssd:Connectors>
        <ssd:Elements>
          <ssd:SignalDictionaryReference name="SubBus" dictionary="Bus">
            <ssd:Connectors>
              <ssd:Connector name="shared" kind="inout"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="down" kind="inout"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:SignalDictionaryReference>
          <ssd:Component name="InnerDown" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
          <ssd:Component name="InnerSrc" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
            <ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="Float64_continuous_input"><ssv:Float64 value="3.25"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>
          </ssd:Component>
          <ssd:Component name="InnerSink" source="resources/Feedthrough.fmu">
            <ssd:Connectors>
              <ssd:Connector name="Float64_continuous_input" kind="input"><ssc:Float64/></ssd:Connector>
              <ssd:Connector name="Float64_continuous_output" kind="output"><ssc:Float64/></ssd:Connector>
            </ssd:Connectors>
          </ssd:Component>
        </ssd:Elements>
        <ssd:Connections>
          <ssd:Connection startElement="InnerSrc" startConnector="Float64_continuous_output" endElement="SubBus" endConnector="shared"/>
          <ssd:Connection startElement="SubBus" startConnector="shared" endElement="InnerSink" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="InnerSink" startConnector="Float64_continuous_output" endConnector="seen"/>
          <ssd:Connection startElement="SubBus" startConnector="down" endElement="InnerDown" endConnector="Float64_continuous_input"/>
          <ssd:Connection startElement="InnerDown" startConnector="Float64_continuous_output" endConnector="seenDown"/>
        </ssd:Connections>
      </ssd:System>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="RootBus" startConnector="shared" endElement="RootReader" endConnector="Float64_continuous_input"/>
      <ssd:Connection startElement="RootReader" startConnector="Float64_continuous_output" endConnector="rootOut"/>
      <ssd:Connection startElement="Sub" startConnector="seen" endConnector="subOut"/>
      <ssd:Connection startElement="RootWriter" startConnector="Float64_continuous_output" endElement="RootBus" endConnector="down"/>
      <ssd:Connection startElement="Sub" startConnector="seenDown" endConnector="downOut"/>
    </ssd:Connections>
    <ssd:SignalDictionaries>
      <ssd:SignalDictionary name="Bus">
        <ssb:SignalDictionary version="2.0">
          <ssb:DictionaryEntry name="shared"><ssc:Float64/></ssb:DictionaryEntry>
          <ssb:DictionaryEntry name="down"><ssc:Float64/></ssb:DictionaryEntry>
        </ssb:SignalDictionary>
      </ssd:SignalDictionary>
    </ssd:SignalDictionaries>
  </ssd:System>
  <ssd:DefaultExperiment startTime="0.0" stopTime="0.8"/>
</ssd:SystemStructureDescription>`;
    const ioPkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': inoutSsd, 'resources/Feedthrough.fmu': feedthroughBytes }), { fileName: 'inoutDict.ssp' });
    const ioImported = await importSspSystem(ioPkg, { prepareFmu: libraryPreparer(directory) });
    assert.equal(ioImported.report.notBroughtIn.filter((item) => item.kind === 'refused').length, 0);
    const ioSamples = await run(ioImported.document, directory, 'Cross-level inout dictionary run');
    const ioRootOut = ioImported.document.nodes.find((candidate) => candidate.name === 'rootOut').states[0].id;
    const ioSubOut = ioImported.document.nodes.find((candidate) => candidate.name === 'subOut').states[0].id;
    assert.equal(ioSamples.at(-1).states.find((s) => s.stateId === ioRootOut).value, 3.25, 'root read 3.25 written by nested system inout reference');
    assert.equal(ioSamples.at(-1).states.find((s) => s.stateId === ioSubOut).value, 3.25, 'nested system inout reference ALSO read back 3.25 from outer Bus.shared');
    const ioDownOut = ioImported.document.nodes.find((candidate) => candidate.name === 'downOut').states[0].id;
    assert.equal(ioSamples.at(-1).states.find((s) => s.stateId === ioDownOut).value, 8.5, 'nested system read 8.5 written into Bus.down at the root');
    console.log('✓ Cross-level inout signal dictionary passed 3.25 up to root AND back into the nested system, and 8.5 from the root down into it.');
} finally {
    await rm(directory, { recursive: true, force: true });
}
