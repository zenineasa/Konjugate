/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// SSP systems with Model Exchange components (docs/proposals/modelExchange.md, stage 3), with the real engine and the FMI Reference FMUs
// 0.0.42 (FMI 2.0):
//
//   1. Three packages made here: Oscillator (VanDerPol with its <CoSimulation> taken out, an FMU offering only Model Exchange, no
//      implementation attribute), Chain (Dahlquist and Feedthrough both asked for implementation="ModelExchange", Dahlquist's x into
//      Feedthrough's input, its output the system's y) and Mixed (Dahlquist in Model Exchange into Feedthrough in Co-Simulation). Opened as
//      the app opens them: each component asking for Model Exchange, or whose FMU offers only it, is an FMU node Konjugate integrates, the
//      others as before; the project requires fmiModelExchange; nothing is a placeholder.
//   2. Konjugate's runs, Euler at h = 2^-10 and Tsit5 at 1e-10, every 0.125 s to t = 2: Dahlquist's x within 1e-9 of e^-t (Tsit5);
//      Feedthrough in Model Exchange gives Dahlquist's x at the same instant, to the bit (its output is worked out at the stages), and in
//      Co-Simulation the x of the step before (Jacobi): to the bit under Tsit5, whose step is the output interval, and x e^h under Euler.
//   3. The round trip: each opened project exported as SSP (src/sspExportBuild.mjs, as File › Export › SSP… builds it) writes its
//      Model Exchange components implementation="ModelExchange" and names them in the plan and the Readme; the package opened again has
//      the same components in Model Exchange and gives the same numbers, to the bit (Open it and compare's comparison, under both
//      methods); exported again, it writes the same implementation attributes.
//   4. A project saved by a Konjugate from before stage 3, holding a placeholder for the oscillator (sspOrigin reason modelExchangeOnly):
//      Replace with its FMU puts a Model Exchange node in its place, which runs as the oscillator opened today, to the bit.
//   5. With KONJUGATE_OPENMODELICA_HOME (an OpenModelica installation, whose OMSimulator reads SSP and runs Model Exchange components;
//      KONJUGATE_OMSIMULATOR_PYTHON names a Python 3.10 or later with lxml, else python3): OMSimulator runs Oscillator and Chain, and the
//      packages Konjugate exported from them, with its explicit Euler at h = 2^-10 and with CVODE at relative tolerance 1e-5
//      (fixtures/modelExchange/omsimulatorSsp.py). Euler equals Konjugate's Euler to the bit for every FMU variable at every 0.125 s on
//      Apple Silicon (the same binaries, the same derivatives; h a power of two makes each h * dx exact), within 1e-12 elsewhere. CVODE is
//      within 5e-3 of Konjugate's Tsit5: OMSimulator's CVODE fails at once at 1e-6 or tighter on these FMUs, and at 1e-5 its own error is
//      about 2e-4 on Dahlquist (against e^-t, where Konjugate's is below 1e-9) and 1.3e-3 on the oscillator, so the gap is CVODE's error;
//      the Euler comparison is the exact one. Mixed is not
//      sent: OMSimulator couples a Co-Simulation component to a strongly coupled system its own way, so the numbers differ by the coupling
//      (the export's Readme says the same numbers hold for Konjugate's Jacobi coupling). Skipped, and said, without OpenModelica.
//
//   node tests/engine/sspModelExchange.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { runWithEngine, validateWithEngine } from '../../src/engineAdapter.mjs';
import { readSspArchive, writeSspArchive } from '../../src/sspPackage.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns } from '../../src/fmuComparison.mjs';
import { replaceInstanceWithFmu } from '../../src/fmuReplacement.mjs';
import { describeInstalledFmuPorts } from '../../src/fmuDescription.mjs';
import { parseSsd } from '../../src/sspModel.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { libraryPreparer, root } from '../sspFixtures.mjs';
import { referenceFmuArchive } from './fixtures/referenceFmuFidelity.mjs';

const STEP = 2 ** -10;
const INTERVAL = 0.125;
const STOP = 2;
const appleSilicon = process.platform === 'darwin' && process.arch === 'arm64';
const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const euler = { targetTime: STOP, globalTimeStep: STEP, outputInterval: INTERVAL, pacing: { mode: 'fastest' } };
const tsit5 = { targetTime: STOP, globalTimeStep: INTERVAL, outputInterval: INTERVAL, method: 'tsit5', tolerance: { relative: 1e-10, absolute: 1e-10 }, pacing: { mode: 'fastest' } };
const lines = [];

// An FMI 2.0 Reference FMU as the packages carry it: its Apple Silicon binary also under darwin64, where OMSimulator (as FMPy 0.3.21) looks
// for an FMI 2.0 FMU's macOS binary; `exchangeOnly` takes its <CoSimulation> out, so it offers Model Exchange only.
async function packagedFmu(name, { exchangeOnly = false } = {}) {
    const files = unzipSync(new Uint8Array(await referenceFmuArchive('2.0', name)));
    for (const [path, bytes] of Object.entries(files)) {
        if (path.startsWith('binaries/aarch64-darwin/') && !path.endsWith('/')) files[path.replace('aarch64-darwin', 'darwin64')] = bytes;
    }
    if (exchangeOnly) files['modelDescription.xml'] = strToU8(strFromU8(files['modelDescription.xml']).replace(/<CoSimulation[\s\S]*?<\/CoSimulation>/, ''));
    return zipSync(files);
}

// Every component names its type, the SSP default, because OMSimulator only reads components that name it.
const header = (name) => `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="${name}">`;
const real = (name, kind) => `<ssd:Connector name="${name}" kind="${kind}"><ssc:Real/></ssd:Connector>`;
const experiment = `<ssd:DefaultExperiment startTime="0" stopTime="${STOP}"/>`;

const oscillatorSsd = `${header('Oscillator')}
  <ssd:System name="Oscillator">
    <ssd:Elements>
      <ssd:Component name="Oscillator" type="application/x-fmu-sharedlibrary" source="resources/VanDerPol.fmu">
        <ssd:Connectors>${real('x0', 'output')}${real('x1', 'output')}</ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
  </ssd:System>
  ${experiment}
</ssd:SystemStructureDescription>`;

const chainSsd = (passImplementation) => `${header('Chain')}
  <ssd:System name="Chain">
    <ssd:Connectors>${real('y', 'output')}</ssd:Connectors>
    <ssd:Elements>
      <ssd:Component name="Source" type="application/x-fmu-sharedlibrary" source="resources/Dahlquist.fmu" implementation="ModelExchange">
        <ssd:Connectors>${real('x', 'output')}</ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="Pass" type="application/x-fmu-sharedlibrary" source="resources/Feedthrough.fmu" implementation="${passImplementation}">
        <ssd:Connectors>${real('Float64_continuous_input', 'input')}${real('Float64_continuous_output', 'output')}</ssd:Connectors>
      </ssd:Component>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Source" startConnector="x" endElement="Pass" endConnector="Float64_continuous_input"/>
      <ssd:Connection startElement="Pass" startConnector="Float64_continuous_output" endConnector="y"/>
    </ssd:Connections>
  </ssd:System>
  ${experiment}
</ssd:SystemStructureDescription>`;

const directory = await mkdtemp(join(tmpdir(), 'konjugateSspModelExchange-'));
const prepareFmu = libraryPreparer(directory);

// The run's samples; a run that fails says why, with the validation's issues when the model does not validate.
async function runOf(document, settings, what) {
    const text = JSON.stringify(stripEdgeGroups(executionProjectDocument(document)));
    const options = { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] };
    let outcome;
    try {
        outcome = await runWithEngine(text, settings, options);
    } catch (error) {
        const report = await validateWithEngine(text, options).catch(() => null);
        throw new Error(`${what}: ${error.message} ${(report?.report?.issues ?? []).map((issue) => issue.message).join(' ')}`);
    }
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

const nodeNamed = (document, name) => document.nodes.find((node) => node.name === name);
const outputState = (document, node, key) => nodeNamed(document, node).implementation.outputs.find((output) => output.key === key).stateId;
const series = (samples, stateId) => samples.map((sample) => sample.states.find((state) => state.stateId === stateId).value);

try {
    const fmus = {
        vanDerPol: await packagedFmu('VanDerPol', { exchangeOnly: true }),
        dahlquist: await packagedFmu('Dahlquist'),
        feedthrough: await packagedFmu('Feedthrough')
    };
    const packages = {
        Oscillator: writeSspArchive({ 'SystemStructure.ssd': oscillatorSsd, 'resources/VanDerPol.fmu': fmus.vanDerPol }),
        Chain: writeSspArchive({ 'SystemStructure.ssd': chainSsd('ModelExchange'), 'resources/Dahlquist.fmu': fmus.dahlquist, 'resources/Feedthrough.fmu': fmus.feedthrough }),
        Mixed: writeSspArchive({ 'SystemStructure.ssd': chainSsd('CoSimulation'), 'resources/Dahlquist.fmu': fmus.dahlquist, 'resources/Feedthrough.fmu': fmus.feedthrough })
    };
    const exchangeComponents = { Oscillator: ['Oscillator'], Chain: ['Source', 'Pass'], Mixed: ['Source'] };
    const steppedComponents = { Oscillator: [], Chain: [], Mixed: ['Pass'] };

    // ---- 1. Opened ---------------------------------------------------------------------------------------------------------------
    const opened = {};
    for (const [name, bytes] of Object.entries(packages)) {
        const imported = await importSspSystem(readSspArchive(bytes, { fileName: `${name}.ssp` }), { prepareFmu });
        const { document, report } = imported;
        assert.deepEqual(report.notBroughtIn.filter((item) => item.kind !== 'notKept'), [], `${name}: everything comes in, nothing a placeholder.`);
        for (const component of exchangeComponents[name]) assert.equal(nodeNamed(document, component).implementation.interface, 'modelExchange', `${name}: ${component} is integrated by Konjugate.`);
        for (const component of steppedComponents[name]) assert.equal(nodeNamed(document, component).implementation.interface, undefined, `${name}: ${component} steps itself.`);
        assert.ok(document.requires.includes('fmiModelExchange'), `${name}: the project requires fmiModelExchange.`);
        opened[name] = imported;
    }
    lines.push('Oscillator (an FMU offering only Model Exchange), Chain (two components asking for it) and Mixed opened with their Model Exchange components integrated by Konjugate, nothing a placeholder');

    // ---- 2. Konjugate's runs -------------------------------------------------------------------------------------------------------
    const runs = {};
    for (const [name, { document }] of Object.entries(opened)) {
        runs[name] = { euler: await runOf(document, euler, `${name} Euler`), tsit5: await runOf(document, tsit5, `${name} Tsit5`) };
        for (const samples of Object.values(runs[name])) assert.equal(samples.length, STOP / INTERVAL + 1, `${name}: a sample every 0.125 s.`);
    }
    for (const name of ['Chain', 'Mixed']) {
        const { document } = opened[name];
        const x = outputState(document, 'Source', 'x');
        const pass = outputState(document, 'Pass', 'float64ContinuousOutput');
        series(runs[name].tsit5, x).forEach((value, index) => assert.ok(Math.abs(value - Math.exp(-index * INTERVAL)) <= 1e-9, `${name} Tsit5: x at t = ${index * INTERVAL} is ${value}, e^-t ${Math.exp(-index * INTERVAL)}.`));
        for (const [method, samples] of Object.entries(runs[name])) {
            const xs = series(samples, x);
            const passes = series(samples, pass);
            if (name === 'Chain') passes.forEach((value, index) => assert.ok(Object.is(value, xs[index]), `Chain ${method}: Pass gives ${value} at t = ${index * INTERVAL}, Source.x is ${xs[index]}.`));
            // In Co-Simulation Pass reads x at the start of each global step: under Tsit5 (a step of 0.125 s, one a sample) the sample before,
            // to the bit; under Euler x of 2^-10 s before, x e^h within rounding.
            else if (method === 'tsit5') passes.slice(1).forEach((value, at) => assert.ok(Object.is(value, xs[at]), `Mixed tsit5: Pass gives ${value} at t = ${(at + 1) * INTERVAL}, Source.x was ${xs[at]} a step before.`));
            else passes.slice(1).forEach((value, at) => assert.ok(Math.abs(value / xs[at + 1] - 1 - (Math.exp(STEP) - 1)) <= 1e-6, `Mixed euler: Pass gives ${value} at t = ${(at + 1) * INTERVAL}, Source.x is ${xs[at + 1]}: not the x of the step before.`));
        }
    }
    lines.push('Dahlquist\'s x within 1e-9 of e^-t under Tsit5; Feedthrough in Model Exchange gives x at the same instant to the bit, in Co-Simulation the x of the step before');

    // ---- 3. The round trip ---------------------------------------------------------------------------------------------------------
    const exported = {};
    for (const [name, { document, name: projectName }] of Object.entries(opened)) {
        const { bytes, plan } = await buildSspExport(structuredClone(document), { fmuDirectory: directory, engineOptions, name: projectName });
        const ssd = parseSsd(plan.files['SystemStructure.ssd']);
        const implementations = Object.fromEntries(ssd.system.elements.filter((element) => element.kind === 'component' && !plan.konjugateParts.some((part) => part.element === element.name)).map((element) => [element.name, element.implementation]));
        assert.deepEqual(implementations, Object.fromEntries([...exchangeComponents[name].map((component) => [component, 'ModelExchange']), ...steppedComponents[name].map((component) => [component, 'CoSimulation'])]), `${name}: each component written as it runs.`);
        assert.deepEqual(plan.modelExchange, exchangeComponents[name], `${name}: the plan names the Model Exchange components.`);
        const readme = strFromU8(readSspArchive(bytes, { fileName: `${name} exported.ssp` }).read('documentation/README.txt'));
        for (const component of exchangeComponents[name]) assert.ok(readme.includes(`${component} is a Model Exchange component`), `${name}: the Readme says ${component} is integrated by the tool that runs it.`);
        const again = await importSspSystem(readSspArchive(bytes, { fileName: `${name} exported.ssp` }), { prepareFmu });
        assert.deepEqual(again.report.notBroughtIn.filter((item) => item.kind !== 'notKept'), [], `${name} exported: everything comes back in.`);
        for (const component of exchangeComponents[name]) assert.equal(nodeNamed(again.document, component).implementation.interface, 'modelExchange', `${name} exported: ${component} is still integrated by Konjugate.`);
        for (const component of steppedComponents[name]) assert.equal(nodeNamed(again.document, component).implementation.interface, undefined, `${name} exported: ${component} still steps itself.`);
        for (const [method, settings] of [['euler', euler], ['tsit5', tsit5]]) {
            const comparison = compareSspRuns({
                original: { document, samples: runs[name][method] },
                opened: { document: again.document, samples: await runOf(again.document, settings, `${name} exported, ${method}`) }, modelName: name
            });
            assert.ok(comparison.identical, `${name} exported, ${method}: ${comparison.title} ${comparison.lines.join(' ')}`);
            assert.deepEqual(comparison.notInExport, [], `${name} exported, ${method}: every state compared.`);
        }
        const twice = parseSsd((await buildSspExport(structuredClone(again.document), { fmuDirectory: directory, engineOptions, name: again.name })).plan.files['SystemStructure.ssd']);
        assert.deepEqual(twice.system.elements.filter((element) => element.kind === 'component').map((element) => [element.name, element.implementation]),
            ssd.system.elements.filter((element) => element.kind === 'component').map((element) => [element.name, element.implementation]), `${name}: exported again, the same implementations.`);
        exported[name] = bytes;
    }
    lines.push('each exported with its Model Exchange components written implementation="ModelExchange" (plan and Readme say so), opened again in Model Exchange with the same numbers to the bit under Euler and Tsit5, and exported again the same');

    // ---- 4. A placeholder from before ----------------------------------------------------------------------------------------------
    const before = await importSspSystem(readSspArchive(packages.Oscillator, { fileName: 'Oscillator.ssp' }), {
        prepareFmu: async () => ({ refused: { reason: 'modelExchangeOnly', detail: 'This FMU offers only Model Exchange, which an SSP import does not bring in yet.', starts: {} } })
    });
    const placeholder = before.document.subsystems.find((subsystem) => subsystem.name === 'Oscillator');
    assert.equal(before.document.subsystemDefinitions.find((definition) => definition.id === placeholder.definitionId).sspOrigin.reason, 'modelExchangeOnly');
    const installed = nodeNamed(opened.Oscillator.document, 'Oscillator').implementation;
    const replaced = replaceInstanceWithFmu(before.document, placeholder.id, { fmuPorts: await describeInstalledFmuPorts(directory, installed.fmuId, installed.fmuVersion), guid: installed.fmuId, version: installed.fmuVersion });
    const replacement = replaced.document.nodes.find((node) => node.id === replaced.nodeId);
    assert.equal(replacement.implementation.interface, 'modelExchange', 'The FMU put in its place runs in Model Exchange.');
    replaced.document.requires = [...new Set([...(replaced.document.requires ?? []), 'fmiModelExchange'])];
    const replacedRun = await runOf(replaced.document, euler, 'Oscillator placeholder replaced');
    for (const key of ['x0', 'x1']) {
        assert.deepEqual(series(replacedRun, replacement.implementation.outputs.find((output) => output.key === key).stateId), series(runs.Oscillator.euler, outputState(opened.Oscillator.document, 'Oscillator', key)), `The replaced placeholder's ${key} is the oscillator's, to the bit.`);
    }
    lines.push('a placeholder an older Konjugate made for the oscillator, replaced with its FMU, runs in Model Exchange as the oscillator opened today, to the bit');

    // ---- 5. OMSimulator ------------------------------------------------------------------------------------------------------------
    const openModelica = process.env.KONJUGATE_OPENMODELICA_HOME;
    if (!openModelica) {
        lines.push('OMSimulator checks skipped: set KONJUGATE_OPENMODELICA_HOME to an OpenModelica installation to run them');
    } else {
        lines.push(await checkOmsimulator(openModelica, { opened, runs, exported, packages }));
    }
    console.log(`✓ SSP with Model Exchange components: ${lines.join('; ')}.`);
} finally {
    await rm(directory, { recursive: true, force: true });
}

// OMSimulator's runs of Oscillator and Chain, as made and as Konjugate exported them, against Konjugate's (section 5 above).
async function checkOmsimulator(home, { opened, runs, exported, packages }) {
    const library = readdirSync(join(home, 'lib')).map((entry) => join(home, 'lib', entry, 'omc')).find((path) => existsSync(join(path, 'OMSimulator', 'ssp.py')));
    assert.ok(library, `No OMSimulator Python package in ${home}/lib/*/omc.`);
    const work = await mkdtemp(join(tmpdir(), 'konjugateOmsSsp-'));
    try {
        const variables = { Oscillator: [['Oscillator', 'x0'], ['Oscillator', 'x1']], Chain: [['Source', 'x'], ['Pass', 'Float64_continuous_output']] };
        const exchange = { Oscillator: ['Oscillator'], Chain: ['Source', 'Pass'] };
        let compared = 0;
        let largestCvode = 0;
        for (const name of ['Oscillator', 'Chain']) {
            for (const [label, bytes] of [['made here', packages[name]], ['exported by Konjugate', exported[name]]]) {
                const ssp = join(work, `${name}-${label === 'made here' ? 'made' : 'exported'}.ssp`);
                await writeFile(ssp, bytes);
                for (const solver of ['euler', 'cvode']) {
                    // One run a process: after a failure OMSimulator cannot create another model.
                    const job = join(work, `${name}-${solver}.json`);
                    const out = join(work, `${name}-${solver}-out.json`);
                    await writeFile(job, JSON.stringify({ out, work, cases: [{ name, ssp, solver, step: STEP, interval: INTERVAL, stop: STOP, exchange: exchange[name], variables: variables[name] }] }));
                    const done = spawnSync(process.env.KONJUGATE_OMSIMULATOR_PYTHON || 'python3', [join(import.meta.dirname, 'fixtures', 'modelExchange', 'omsimulatorSsp.py'), job],
                        { encoding: 'utf8', env: { ...process.env, PYTHONPATH: library }, maxBuffer: 64 * 1024 * 1024 });
                    if (done.status !== 0 || !existsSync(out)) throw new Error(`OMSimulator could not run ${name} (${label}, ${solver}): ${done.stderr}`);
                    const result = JSON.parse(await readFile(out, 'utf8')).runs[0];
                    assert.ok(result.ok, `OMSimulator could not run ${name} (${label}, ${solver}): ${result.error}\n${result.trace ?? ''}`);
                    const { document } = opened[name];
                    for (const [component, variable] of variables[name]) {
                        // The FMU node's state named after the variable (its output's state).
                        const stateId = nodeNamed(document, component).states.find((state) => state.name === variable).id;
                        const konjugate = series(runs[name][solver === 'euler' ? 'euler' : 'tsit5'], stateId);
                        const other = result.values[`${component}.${variable}`];
                        assert.equal(other.length, konjugate.length, `${name} (${label}, ${solver}): ${component}.${variable} has ${other.length} values in OMSimulator.`);
                        konjugate.forEach((value, index) => {
                            compared += 1;
                            const time = index * INTERVAL;
                            assert.ok(Math.abs(result.time[index] - time) < 1e-12, `${name}: OMSimulator's sample ${index} is at ${result.time[index]}.`);
                            if (solver === 'euler') {
                                assert.ok(appleSilicon ? Object.is(value, other[index]) : Math.abs(value - other[index]) <= 1e-12 * Math.max(1, Math.abs(other[index])),
                                    `${name} (${label}) Euler: ${component}.${variable} at t = ${time} is ${value} in Konjugate, ${other[index]} in OMSimulator.`);
                            } else {
                                const gap = Math.abs(value - other[index]);
                                largestCvode = Math.max(largestCvode, gap);
                                assert.ok(gap <= 5e-3, `${name} (${label}): ${component}.${variable} at t = ${time} is ${value} in Konjugate's Tsit5, ${other[index]} in OMSimulator's CVODE.`);
                            }
                        });
                    }
                }
            }
        }
        return `OMSimulator ran Oscillator and Chain, as made and as Konjugate exported them: Euler at h = 2^-10 ${appleSilicon ? 'equal to Konjugate\'s to the bit' : 'within 1e-12 of Konjugate\'s'}, CVODE at 1e-5 within ${largestCvode.toExponential(1)} of Konjugate's Tsit5 (${compared} values)`;
    } finally {
        await rm(work, { recursive: true, force: true });
    }
}
