/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Confirms src/fmiExport.mjs/fmiCodeGen.mjs's compiled FMU is not just internally consistent
// (tests/fmiCodeGen.test.mjs, structural assertions only) but a real, standard-compliant artifact
// that numerically matches the REAL Konjugate engine -- the actual claim the feature makes. Unlike
// codeExportFidelity.mjs's plain export, this fixture includes a live parameter driven via
// fmi2SetReal mid-run, since that is the one place FMU export's fidelity story genuinely differs
// from the plain export (a standalone program has no runtime control stream to receive a live
// value from; an FMI host's repeated SetReal/DoStep calls are exactly that). Also exercises
// rollback (fmi2Get/SetFMUstate, via FMPy's low-level FMU2Slave API, since this fixture has no
// provider and so genuinely supports it) and confirms a *constant* parameter is really tunable --
// not just declared -- by re-running the real engine with a different value for it and confirming
// the FMU matches that second run once the same value is set via fmi2SetReal.
//
// Needs a C++ compiler (to build the FMU, same as codeExportFidelity.mjs) and FMPy
// (`pip install fmpy`, PYTHON env var to select the interpreter) -- a genuine, independent,
// standard-compliant FMI simulator, not just this project's own driver, so this also confirms the
// .fmu is actually loadable by real FMI tooling, not merely self-consistent. Skips (not a failure)
// when FMPy isn't importable, so this is a separate, explicitly-invoked script rather than part of
// the npm run test:engine chain. tests/engine/fmiRoundTrip.mjs covers the same fixture with a
// dependency-free (no FMPy) dlopen-based check instead -- see that file for why both exist.

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { decodeResultFile } from '../../src/engineProtocol.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import { encodeProjectFile } from '../../src/projectFile.mjs';
import {
    absoluteTolerance, closeEnough, communicationStepSize, document, execute,
    globalTimeStep, orderedStateNames, relativeTolerance, runRealEngine, stateIds, stateNameByStateId, targetTime, fmpyPlatforms
} from './fixtures/fmuFidelityFixture.mjs';
import { everyOperationDocument } from './fixtures/everyOperationFixture.mjs';
import { verletDocument } from './fixtures/verletFixture.mjs';
import { olderNodeProgramDocument, olderStateNames } from './fixtures/olderNodeProgramFixture.mjs';
import { decaying, fouled, latched, methods as programMethods, pid as pidModel, pidCpp } from './fixtures/programModels.mjs';

const executable = process.argv[2] ?? join(import.meta.dirname, '..', '..', 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const python = process.env.PYTHON || 'python3';

const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuFidelity-'));
try {
    if ((await execute(python, ['-c', 'import fmpy'])).code !== 0) {
        console.log('  (skipping FMU fidelity check: fmpy not importable -- pip install fmpy)');
    } else {
        // --- 1. run the real engine, with the same live-parameter override an FMI host would apply ---
        const engineResult = await runRealEngine(executable, directory, document, 'fixture');

        // --- 2. build the real FMU ---
        const documentWithRunConfig = { ...document, runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize }], activeRunConfigurationId: 900 };
        const fmuBuffer = await generateFmuPackage(documentWithRunConfig, {
            modelName: 'fmuFidelityFixture',
            engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
        });
        const fmuPath = join(directory, 'fixture.fmu');
        await writeFile(fmuPath, fmuBuffer);

        // This fixture has no provider, so it must declare (and actually support) rollback.
        const xml = Buffer.from(unzipSync(fmuBuffer)['modelDescription.xml']).toString('utf8');
        assert.match(xml, /canGetAndSetFMUstate="true"/, 'A providerless FMU should declare rollback support.');
        // The XML variable name is the parameter's own symbol ("c"), not its display name.
        assert.match(xml, /name="c"[^>]*causality="parameter"[^>]*variability="tunable"/,
            'The constant "coupling" parameter should be exposed as a tunable FMI parameter.');

        // --- 3. simulate the FMU with FMPy (an independent, standard-compliant FMI simulator) ---
        const driverPath = join(directory, 'driveFmu.py');
        await writeFile(driverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description

md = read_model_description(${JSON.stringify(fmuPath)})
names = [v.name for v in md.modelVariables]
result = simulate_fmu(${JSON.stringify(fmuPath)}, start_time=0.0, stop_time=${targetTime},
    output_interval=${communicationStepSize}, start_values={'k': 0.2},
    output=[n for n in names if n != 'k'])
rows = [dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]
print(json.dumps(rows))
`, 'utf8');
        const simulation = await execute(python, [driverPath]);
        assert.equal(simulation.code, 0, 'FMPy must simulate the exported FMU successfully.');
        const rows = JSON.parse(simulation.stdout.trim().split('\n').at(-1));

        // --- 4. compare FMPy's simulation against the real engine at every sampled time ---
        let comparisons = 0;
        for (const engineSample of engineResult.samples) {
            const row = rows.find((candidate) => Math.abs(candidate.time - engineSample.time) < 1e-6);
            assert.ok(row, `FMPy did not report a row at t=${engineSample.time}.`);
            for (const state of engineSample.states) {
                const name = stateNameByStateId[state.stateId];
                const fmuValue = row[name];
                assert.ok(Number.isFinite(fmuValue), `FMU did not report a finite value for ${name} at t=${engineSample.time}.`);
                assert.ok(closeEnough(fmuValue, state.value, absoluteTolerance, relativeTolerance),
                    `FMU diverges from the real engine for ${name} at t=${engineSample.time}: engine=${state.value}, fmu=${fmuValue}.`);
                comparisons += 1;
            }
        }
        assert.ok(comparisons >= orderedStateNames.length * engineResult.samples.length, `Expected all ${orderedStateNames.length} states compared at every sampled time.`);

        // --- 5. rollback: capture state mid-run, step further, roll back, confirm an exact match ---
        // via FMPy's low-level FMU2Slave API (the high-level simulate_fmu wrapper has no get/set
        // FMU state support), a real, independent implementation of fmi2Get/SetFMUstate -- not
        // just this project's own dlopen-based driver (see fmiRoundTrip.mjs).
        const rollbackDriverPath = join(directory, 'driveRollback.py');
        await writeFile(rollbackDriverPath, `
import json, shutil
${fmpyPlatforms}
from fmpy import read_model_description, extract
from fmpy.fmi2 import FMU2Slave

fmu_path = ${JSON.stringify(fmuPath)}
md = read_model_description(fmu_path)
vr_by_name = {v.name: v.valueReference for v in md.modelVariables}
unzipdir = extract(fmu_path)
fmu = FMU2Slave(guid=md.guid, unzipDirectory=unzipdir, modelIdentifier=md.coSimulation.modelIdentifier, instanceName='rollback')
fmu.instantiate()
fmu.setupExperiment(startTime=0.0)
fmu.enterInitializationMode()
fmu.exitInitializationMode()
fmu.setReal([vr_by_name['k']], [0.2])  # matches the baseline run above

# Looked up by name rather than hardcoded, so this can't silently drift from whatever order
# assignValueReferences() (src/fmiCodeGen.mjs) actually assigns.
value_references = [vr_by_name[name] for name in ('Source.Level', 'Squarer.Value', 'Adder.Value', 'Coupled.Value')]
step = ${communicationStepSize}
for _ in range(3): fmu.doStep(currentCommunicationPoint=0, communicationStepSize=step)
captured = fmu.getReal(value_references)
snapshot = fmu.getFMUstate()
fmu.doStep(currentCommunicationPoint=0, communicationStepSize=step)
moved = fmu.getReal(value_references)
fmu.setFMUstate(snapshot)
restored = fmu.getReal(value_references)
fmu.freeFMUstate(snapshot)
fmu.terminate()
fmu.freeInstance()
shutil.rmtree(unzipdir, ignore_errors=True)
print(json.dumps({'captured': captured, 'moved': moved, 'restored': restored}))
`, 'utf8');
        const rollbackRun = await execute(python, [rollbackDriverPath]);
        assert.equal(rollbackRun.code, 0, "FMPy's low-level rollback driver must run successfully.");
        const rollback = JSON.parse(rollbackRun.stdout.trim().split('\n').at(-1));
        assert.notDeepEqual(rollback.moved, rollback.captured, 'Sanity check: state should have moved further before rollback.');
        for (let index = 0; index < rollback.captured.length; index += 1) {
            assert.ok(closeEnough(rollback.restored[index], rollback.captured[index], absoluteTolerance, relativeTolerance),
                `Rollback did not restore state index ${index} exactly: captured=${rollback.captured[index]}, restored=${rollback.restored[index]}.`);
        }
        console.log('✓ FMU rollback: fmi2Get/SetFMUstate round-tripped correctly via FMPy\'s independent FMI2Slave.');

        // --- 6. a *constant* parameter is genuinely tunable, not just declared: re-run the real
        // engine with a different "coupling" value, then confirm the FMU matches that second run
        // once the same value is set via fmi2SetReal (not the value baked in at export time) ---
        const tunedCoupling = 0.35; // export baked 0.15 (see paramIds.coupling above)
        const tunedDocument = structuredClone(document);
        tunedDocument.edges.find((edge) => edge.id === 202).parameters[0].value = tunedCoupling;
        const tunedEngineResult = await runRealEngine(executable, directory, tunedDocument, 'tuned');
        const tunedFinal = tunedEngineResult.samples.at(-1).states.find((state) => state.stateId === stateIds.coupled).value;

        const tunedDriverPath = join(directory, 'driveTuned.py');
        await writeFile(tunedDriverPath, `
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(fmuPath)}, start_time=0.0, stop_time=${targetTime},
    output_interval=${communicationStepSize}, start_values={'k': 0.2, 'c': ${tunedCoupling}},
    output=['Coupled.Value'])
print(float(result[-1]['Coupled.Value']))
`, 'utf8');
        const tunedRun = await execute(python, [tunedDriverPath]);
        assert.equal(tunedRun.code, 0, 'FMPy must simulate the FMU with the tuned parameter successfully.');
        const tunedFmuFinal = Number(tunedRun.stdout.trim().split('\n').at(-1));
        assert.ok(closeEnough(tunedFmuFinal, tunedFinal, absoluteTolerance, relativeTolerance),
            `Setting the "coupling" parameter via fmi2SetReal should reproduce the real engine's run with that same value: engine=${tunedFinal}, fmu=${tunedFmuFinal}.`);
        console.log('✓ FMU tunable parameter: setting "coupling" via fmi2SetReal matched a real engine run using that same value, not the value baked in at export time.');

        // --- 7. A program in the current format (docs/proposals/programSdkV2.md, Export parity): the digital PID example in C++, a node's
        // program with a clock, a random sensor and memory, setting an Update. The FMU gives the engine's numbers, declares rollback, and a
        // run restored from fmi2GetFMUstate mid-run continues to the bit, its memory (the controller's integral, its held command, the
        // sensor's random stream) restored with the states ---
        {
            const root = join(import.meta.dirname, '..', '..');
            const shared = [['setpoint', 293.15, 'K'], ['kp', 50, 'W/K'], ['ki', 5, 'W/(K*s)'], ['kd', 1, 'W*s/K'], ['maxPower', 2000, 'W'], ['sensorNoise', 0.1, 'K']]
                .map(([symbol, value, unit], index) => ({ id: 500 + index, name: symbol, symbol, value, unit, mode: 'constant' }));
            const pidTimeStep = 0.005;
            const pidCommunication = 0.05;
            const pidTarget = 1;
            const pid = {
                format: 'konjugate', version: 1, metadata: { projectName: 'Heated room' }, sharedParameters: shared,
                nodes: [{
                    id: 1, name: 'Heater', updates: 'settle',
                    states: [
                        { id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K', kind: 'rate' },
                        { id: 12, name: 'Power', symbol: 'power', initialValue: 0, unit: 'W', kind: 'update' }
                    ],
                    sourceTerms: [{
                        id: 101, state: 'temperature', expression: '(power - 50 (temperature - 280)) / 1000',
                        expressionModel: {
                            latex: '', output: { stateId: 11 },
                            mathJson: ['Divide', ['Add', 'power', ['Negate', ['Multiply', 50, ['Add', 'temperature', -280]]]], 1000],
                            bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'temperature' }, { kind: 'state', nodeId: 1, stateId: 12, symbol: 'power' }]
                        }
                    }],
                    implementation: {
                        kind: 'cpp', providerApiVersion: 2, source: await readFile(join(root, 'examples', 'providers', 'pidController.cpp'), 'utf8'),
                        bindings: [{ key: 'measurement', kind: 'state', nodeId: 1, stateId: 11 }, ...shared.map((parameter) => ({ key: parameter.symbol, kind: 'parameter', sharedParameterId: parameter.id }))],
                        outputs: [{ key: 'power', stateId: 12 }]
                    }
                }],
                edges: [],
                runConfigurations: [{ id: 900, globalTimeStep: pidTimeStep, outputInterval: pidCommunication }],
                activeRunConfigurationId: 900
            };
            const modelPath = join(directory, 'pid.kjt');
            const configurationPath = join(directory, 'pidConfiguration.json');
            const resultPath = join(directory, 'pidResult.bin');
            await writeFile(modelPath, await encodeProjectFile(JSON.stringify(pid)));
            await writeFile(configurationPath, JSON.stringify({ name: 'pid', targetTime: pidTarget, globalTimeStep: pidTimeStep, outputInterval: pidCommunication,
                execution: { backend: 'serial' }, providers: { cpp: { sdkPath: join(root, 'engine') } } }));
            const pidRun = await execute(executable, ['run', modelPath, '--configuration', configurationPath, '--output', resultPath]);
            assert.equal(pidRun.code, 0, `The engine must run the PID model: ${pidRun.stderr ?? ''}`);
            const pidEngine = decodeResultFile(await readFile(resultPath));
            const pidFmu = await generateFmuPackage(pid, { modelName: 'pidFidelityFixture', engineOptions: { applicationPath: root, resourcesPath: '', packaged: false } });
            const pidFmuPath = join(directory, 'pid.fmu');
            await writeFile(pidFmuPath, pidFmu);
            assert.match(Buffer.from(unzipSync(pidFmu)['modelDescription.xml']).toString('utf8'), /canGetAndSetFMUstate="true"/,
                'An FMU whose programs are all in the current format declares rollback: their memory is in its state.');
            const pidDriverPath = join(directory, 'drivePid.py');
            await writeFile(pidDriverPath, `
import json, shutil
${fmpyPlatforms}
from fmpy import read_model_description, extract
from fmpy.fmi2 import FMU2Slave

fmu_path = ${JSON.stringify(pidFmuPath)}
md = read_model_description(fmu_path)
vr = {v.name: v.valueReference for v in md.modelVariables}
refs = [vr['Heater.Temperature'], vr['Heater.Power']]
unzipdir = extract(fmu_path)
fmu = FMU2Slave(guid=md.guid, unzipDirectory=unzipdir, modelIdentifier=md.coSimulation.modelIdentifier, instanceName='pid')
fmu.instantiate()
fmu.setupExperiment(startTime=0.0)
fmu.enterInitializationMode()
fmu.exitInitializationMode()
step = ${pidCommunication}
rows = [[0.0] + fmu.getReal(refs)]
time = 0.0
for index in range(${Math.round(pidTarget / pidCommunication)}):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=step)
    time = (index + 1) * step
    rows.append([time] + fmu.getReal(refs))
    if index == 7:
        snapshot = fmu.getFMUstate()
        snapshot_time = time
onwards = rows[9:]
fmu.setFMUstate(snapshot)
again = []
time = snapshot_time
for index in range(8, ${Math.round(pidTarget / pidCommunication)}):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=step)
    time = (index + 1) * step
    again.append([time] + fmu.getReal(refs))
fmu.freeFMUstate(snapshot)
fmu.terminate()
fmu.freeInstance()
shutil.rmtree(unzipdir, ignore_errors=True)
print(json.dumps({'rows': rows, 'onwards': onwards, 'again': again}))
`, 'utf8');
            const pidSimulation = await execute(python, [pidDriverPath]);
            assert.equal(pidSimulation.code, 0, `FMPy must drive the PID FMU: ${pidSimulation.stderr ?? ''}`);
            const driven = JSON.parse(pidSimulation.stdout.trim().split('\n').at(-1));
            for (const sample of pidEngine.samples) {
                const row = driven.rows.find((candidate) => Math.abs(candidate[0] - sample.time) < 1e-9);
                assert.ok(row, `The PID FMU must report a row at t = ${sample.time}.`);
                sample.states.forEach((state, index) => assert.ok(Math.abs(row[index + 1] - state.value) <= 1e-12 * Math.max(1, Math.abs(state.value)),
                    `The PID FMU must give the engine's numbers: at t = ${sample.time} state ${state.stateId} is ${row[index + 1]}, the engine ${state.value}.`));
                comparisons += sample.states.length;
            }
            assert.ok(driven.rows.at(-1)[2] > 0, 'The heater must be on.');
            assert.deepEqual(driven.again, driven.onwards, 'A PID FMU restored from fmi2GetFMUstate mid-run must continue to the bit.');
            console.log('✓ FMU program in the current format: the PID example matched the engine, and a restore from fmi2GetFMUstate continued to the bit.');
        }

        // --- 8. Verlet, node by node (docs/proposals/integrators.md): an FMU of nodes integrated with Verlet steps as the engine does ---
        const verlet = { ...verletDocument(), runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize }], activeRunConfigurationId: 900 };
        const verletEngine = await runRealEngine(executable, directory, verlet, 'verlet');
        const verletFmuPath = join(directory, 'verlet.fmu');
        await writeFile(verletFmuPath, await generateFmuPackage(verlet, {
            modelName: 'verletFidelityFixture',
            engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
        }));
        const verletDriverPath = join(directory, 'driveVerlet.py');
        await writeFile(verletDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
names = ['Drive.D', 'Mass.V', 'Mass.X', 'Pendulum.Angle', 'Pendulum.Rate']
result = simulate_fmu(${JSON.stringify(verletFmuPath)}, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize}, output=names)
print(json.dumps([dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]))
`, 'utf8');
        const verletSimulation = await execute(python, [verletDriverPath]);
        assert.equal(verletSimulation.code, 0, 'FMPy must simulate the Verlet FMU successfully.');
        const verletRows = JSON.parse(verletSimulation.stdout.trim().split('\n').at(-1));
        const verletNames = { 11: 'Drive.D', 21: 'Mass.V', 22: 'Mass.X', 31: 'Pendulum.Angle', 32: 'Pendulum.Rate' };
        let largestVerletDifference = 0;
        for (const sample of verletEngine.samples) {
            const row = verletRows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
            assert.ok(row, `FMPy did not report a Verlet row at t=${sample.time}.`);
            for (const { stateId, value } of sample.states) {
                largestVerletDifference = Math.max(largestVerletDifference, Math.abs(row[verletNames[stateId]] - value) / Math.max(1, Math.abs(value)));
                comparisons += 1;
            }
        }
        assert.ok(largestVerletDifference < 1e-12, `The Verlet FMU should give the engine's numbers, differed by ${largestVerletDifference}.`);
        console.log(`✓ FMU Verlet: FMPy's simulation matched the real engine, largest relative difference ${largestVerletDifference.toExponential(2)}.`);

        // --- 8b. Resets at events (docs/proposals/resetAtEvent.md): an FMU of a ball that bounces, its bounce a reset applied at the end of
        // the substep it falls below the floor in, as the engine applies it under Euler, node by node; a state captured before a bounce and
        // restored gives the same values after it; and under a whole-model method the export refuses the resets by name ---
        const resetBinding = (stateId, symbol) => ({ kind: 'state', nodeId: 1, stateId, symbol });
        const bounced = ['Negate', ['Multiply', 'restitution', 'velocity']];
        const ball = {
            format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
            nodes: [{ id: 1, name: 'Ball', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 4 },
                states: [{ id: 11, name: 'Height', symbol: 'height', initialValue: 1, unit: 'm' }, { id: 12, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s' }],
                sourceTerms: [
                    { id: 101, state: 'height', expression: 'v', expressionModel: { latex: 'v', bindings: [resetBinding(12, 'velocity')], output: { stateId: 11 }, mathJson: 'velocity' } },
                    { id: 102, state: 'velocity', expression: 'g', expressionModel: { latex: 'g', bindings: [resetBinding(11, 'height'), resetBinding(12, 'velocity'), { kind: 'parameter', parameterId: 103, symbol: 'gravity' }],
                        output: { stateId: 12 }, mathJson: ['Which', ['Or', ['Greater', 'height', '0'], ['Greater', 'velocity', '0']], ['Negate', 'gravity'], 'True', '0'] },
                    parameters: [{ id: 103, name: 'Gravity', symbol: 'gravity', value: 9.81, unit: 'm/s²', mode: 'constant' }] }
                ],
                resets: [{ id: 104, state: 'velocity', stateId: 12, when: { latex: 'c', mathJson: ['Less', 'height', '0'] },
                    value: { latex: 'v', mathJson: ['Which', ['Greater', bounced, 'restSpeed'], bounced, 'True', '0'] },
                    bindings: [resetBinding(11, 'height'), resetBinding(12, 'velocity'), { kind: 'parameter', parameterId: 105, symbol: 'restitution' }, { kind: 'parameter', parameterId: 106, symbol: 'restSpeed' }],
                    parameters: [{ id: 105, name: 'Restitution', symbol: 'restitution', value: 0.8, unit: '', mode: 'constant' }, { id: 106, name: 'Rest speed', symbol: 'restSpeed', value: 0.5, unit: 'm/s', mode: 'constant' }] }],
                appearance: { type: 'primitive', shape: 'sphere', color: '#c0613f' } }],
            edges: [], runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize }], activeRunConfigurationId: 900
        };
        const ballEngine = await runRealEngine(executable, directory, ball, 'ball');
        assert.ok(ballEngine.resetsAtSubsteps?.fired > 0, 'The ball must bounce in the engine run.');
        const ballFmuPath = join(directory, 'ball.fmu');
        await writeFile(ballFmuPath, await generateFmuPackage(ball, { modelName: 'ballFidelityFixture', engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false } }));
        const ballDriverPath = join(directory, 'driveBall.py');
        await writeFile(ballDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description, extract
from fmpy.fmi2 import FMU2Slave
path = ${JSON.stringify(ballFmuPath)}
names = ['Ball.Height', 'Ball.Velocity']
result = simulate_fmu(path, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize}, output=names)
rows = [dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]
description = read_model_description(path)
references = {variable.name: variable.valueReference for variable in description.modelVariables}
fmu = FMU2Slave(guid=description.guid, unzipDirectory=extract(path), modelIdentifier=description.coSimulation.modelIdentifier, instanceName='ball')
fmu.instantiate(); fmu.setupExperiment(startTime=0.0); fmu.enterInitializationMode(); fmu.exitInitializationMode()
time = 0.0
for _ in range(2):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
saved = fmu.getFMUstate(); saved_time = time
for _ in range(4):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
first = fmu.getReal([references[name] for name in names])
fmu.setFMUstate(saved); time = saved_time
for _ in range(4):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
second = fmu.getReal([references[name] for name in names])
print(json.dumps({'rows': rows, 'first': first, 'second': second}))
`, 'utf8');
        const ballSimulation = await execute(python, [ballDriverPath]);
        assert.equal(ballSimulation.code, 0, 'FMPy must simulate the ball FMU successfully.');
        const ballRun = JSON.parse(ballSimulation.stdout.trim().split('\n').at(-1));
        let largestBallDifference = 0;
        for (const sample of ballEngine.samples) {
            const row = ballRun.rows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
            assert.ok(row, `FMPy did not report a ball row at t=${sample.time}.`);
            for (const { stateId, value } of sample.states) {
                largestBallDifference = Math.max(largestBallDifference, Math.abs(row[stateId === 11 ? 'Ball.Height' : 'Ball.Velocity'] - value) / Math.max(1, Math.abs(value)));
                comparisons += 1;
            }
        }
        assert.ok(largestBallDifference < 1e-12, `The ball FMU should give the engine's numbers, differed by ${largestBallDifference}.`);
        assert.deepEqual(ballRun.second, ballRun.first, 'A state captured before a bounce and restored gives the same values after it.');
        await assert.rejects(generateFmuPackage({ ...ball, runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize, method: 'rungeKutta4' }] },
            { modelName: 'ballRk4', engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false } }), /an FMU writes them only under Euler/);
        console.log(`✓ FMU resets: FMPy's simulation of the bouncing ball matched the real engine (largest relative difference ${largestBallDifference.toExponential(2)}), a restore across a bounce continued to the bit, and a whole-model method is refused by name.`);

        // --- 8c. A relationship's resets (docs/proposals/resetAtEvent.md, stage 3): an FMU of pulse coupling, A's relationship to B setting A
        // and kicking B when A fires, B's own reset firing in the round after a kick takes it over, all at the end of the global step as the
        // engine applies them under Euler, node by node; a state captured before a spike and restored gives the same values after it ---
        const pulseBinding = (nodeId, stateId, symbol) => ({ kind: 'state', nodeId, stateId, symbol });
        const pulseParameter = (id, symbol, value) => ({ id, name: symbol, symbol, value, unit: '', mode: 'constant' });
        const leakTerm = (id, nodeId, stateId, current, currentId) => ({ id, state: 'v', expression: 'l', expressionModel: { latex: 'l',
            bindings: [pulseBinding(nodeId, stateId, 'v'), { kind: 'parameter', parameterId: currentId, symbol: 'current' }, { kind: 'parameter', parameterId: currentId + 1, symbol: 'tau' }],
            output: { stateId }, mathJson: ['Divide', ['Add', 'current', ['Negate', 'v']], 'tau'] }, parameters: [pulseParameter(currentId, 'current', current), pulseParameter(currentId + 1, 'tau', 0.1)] });
        const pulses = {
            format: 'konjugate', version: 1, requires: ['resets'], metadata: { units: 'SI' },
            nodes: [
                { id: 1, name: 'A', position: [0, 0, 0], numerics: { substepsPerGlobalStep: 2 }, states: [{ id: 11, name: 'Potential', symbol: 'v', initialValue: 0, unit: '' }],
                    sourceTerms: [leakTerm(101, 1, 11, 1.5, 102)], appearance: { type: 'primitive', shape: 'sphere', color: '#c0613f' } },
                { id: 2, name: 'B', position: [1, 0, 0], numerics: { substepsPerGlobalStep: 2 }, states: [{ id: 21, name: 'Potential', symbol: 'v', initialValue: 0.5, unit: '' }],
                    sourceTerms: [leakTerm(201, 2, 21, 0.9, 202)],
                    resets: [{ id: 204, state: 'v', stateId: 21, when: { latex: 'c', mathJson: ['Greater', 'v', 'theta'] }, value: { latex: '0', mathJson: '0' },
                        bindings: [pulseBinding(2, 21, 'v'), { kind: 'parameter', parameterId: 205, symbol: 'theta' }], parameters: [pulseParameter(205, 'theta', 1)] }],
                    appearance: { type: 'primitive', shape: 'sphere', color: '#3f8fc0' } }
            ],
            edges: [{ id: 30, name: 'Pulse', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', enabled: true, equation: '',
                equationModel: { latex: '', output: { role: 'target', stateId: 21 }, bindings: [], mathJson: null },
                parameters: [pulseParameter(31, 'threshold', 1), pulseParameter(32, 'strength', 0.2)],
                resets: [
                    { id: 33, role: 'source', stateId: 11, when: { latex: 'c', mathJson: ['Greater', 'vA', 'threshold'] }, value: { latex: '0', mathJson: '0' },
                        bindings: [pulseBinding(1, 11, 'vA'), { kind: 'parameter', parameterId: 31, symbol: 'threshold' }] },
                    { id: 34, role: 'target', stateId: 21, when: { latex: 'c', mathJson: ['Greater', 'vA', 'threshold'] }, value: { latex: 'k', mathJson: ['Add', 'vB', 'strength'] },
                        bindings: [pulseBinding(1, 11, 'vA'), pulseBinding(2, 21, 'vB'), { kind: 'parameter', parameterId: 31, symbol: 'threshold' }, { kind: 'parameter', parameterId: 32, symbol: 'strength' }] }
                ],
                appearance: { color: '#9c83c4', offset: 0 } }],
            runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize }], activeRunConfigurationId: 900
        };
        const pulsesEngine = await runRealEngine(executable, directory, pulses, 'pulses');
        assert.ok(pulsesEngine.resetsAtSubsteps?.eventList.some((event) => event.resetId === 34), 'B must be kicked in the engine run.');
        assert.ok(pulsesEngine.resetsAtSubsteps.eventList.some((event) => event.resetId === 204 && event.round === 1), 'A kick must take B over, firing its own reset in round 1.');
        const pulsesFmuPath = join(directory, 'pulses.fmu');
        await writeFile(pulsesFmuPath, await generateFmuPackage(pulses, { modelName: 'pulsesFidelityFixture', engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false } }));
        const pulsesDriverPath = join(directory, 'drivePulses.py');
        await writeFile(pulsesDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description, extract
from fmpy.fmi2 import FMU2Slave
path = ${JSON.stringify(pulsesFmuPath)}
names = ['A.Potential', 'B.Potential']
result = simulate_fmu(path, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize}, output=names)
rows = [dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]
description = read_model_description(path)
references = {variable.name: variable.valueReference for variable in description.modelVariables}
fmu = FMU2Slave(guid=description.guid, unzipDirectory=extract(path), modelIdentifier=description.coSimulation.modelIdentifier, instanceName='pulses')
fmu.instantiate(); fmu.setupExperiment(startTime=0.0); fmu.enterInitializationMode(); fmu.exitInitializationMode()
time = 0.0
for _ in range(1):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
saved = fmu.getFMUstate(); saved_time = time
for _ in range(6):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
first = fmu.getReal([references[name] for name in names])
fmu.setFMUstate(saved); time = saved_time
for _ in range(6):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
second = fmu.getReal([references[name] for name in names])
print(json.dumps({'rows': rows, 'first': first, 'second': second}))
`, 'utf8');
        const pulsesSimulation = await execute(python, [pulsesDriverPath]);
        assert.equal(pulsesSimulation.code, 0, `FMPy must simulate the pulses FMU successfully: ${pulsesSimulation.stderr ?? ''}`);
        const pulsesRun = JSON.parse(pulsesSimulation.stdout.trim().split('\n').at(-1));
        let largestPulsesDifference = 0;
        for (const sample of pulsesEngine.samples) {
            const row = pulsesRun.rows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
            assert.ok(row, `FMPy did not report a pulses row at t=${sample.time}.`);
            for (const { stateId, value } of sample.states) {
                largestPulsesDifference = Math.max(largestPulsesDifference, Math.abs(row[stateId === 11 ? 'A.Potential' : 'B.Potential'] - value) / Math.max(1, Math.abs(value)));
                comparisons += 1;
            }
        }
        assert.ok(largestPulsesDifference < 1e-12, `The pulses FMU should give the engine's numbers, differed by ${largestPulsesDifference}.`);
        assert.deepEqual(pulsesRun.second, pulsesRun.first, 'A state captured before a spike and restored gives the same values after it.');
        // Without B's own reset, which is refused first, by its node's name.
        const pulsesAlone = { ...structuredClone(pulses), runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize, method: 'rungeKutta4' }] };
        delete pulsesAlone.nodes[1].resets;
        await assert.rejects(generateFmuPackage(pulsesAlone,
            { modelName: 'pulsesRk4', engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false } }), /Relationship "Pulse" has resets/);
        console.log(`✓ FMU relationship resets: FMPy's simulation of pulse coupling matched the real engine (largest relative difference ${largestPulsesDifference.toExponential(2)}), a restore across a spike continued to the bit, and a whole-model method is refused by name.`);

        // --- 8d. Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators): an FMU of three fireflies, x' = 2 - x, each going to 0
        // at x >= 1 by its own reset and pulsing the others (x+ = x + 0.15) as it rises through 1, read at the global step's end against each
        // node's states before its own reset; one kicked to 1 is absorbed and sends no pulse. A state restored across a flash continues to the bit ---
        const fireflies = {
            format: 'konjugate', version: 1, requires: ['resets', 'resetCrossings'], metadata: { units: 'SI' },
            nodes: [[1, 0.95], [2, 0.3], [3, 0.9]].map(([index, start]) => ({
                id: index, name: `Firefly ${index}`, position: [index, 0, 0], numerics: { substepsPerGlobalStep: 2 },
                states: [{ id: 10 * index + 1, name: 'Excitation', symbol: 'x', initialValue: start, unit: '' }],
                sourceTerms: [{ id: 100 * index, state: 'x', expression: 'x', expressionModel: { latex: 'x', bindings: [pulseBinding(index, 10 * index + 1, 'x')], output: { stateId: 10 * index + 1 },
                    mathJson: ['Add', '2', ['Negate', 'x']] }, parameters: [] }],
                resets: [{ id: 100 * index + 1, state: 'x', stateId: 10 * index + 1, when: { latex: 'c', mathJson: ['GreaterEqual', 'x', '1'] }, value: { latex: '0', mathJson: '0' },
                    bindings: [pulseBinding(index, 10 * index + 1, 'x')], parameters: [] }],
                appearance: { type: 'primitive', shape: 'sphere', color: '#d9b43c' }
            })),
            edges: [[1, 2], [1, 3], [2, 3]].map(([a, b], position) => {
                const reads = [pulseBinding(a, 10 * a + 1, 'xA'), pulseBinding(b, 10 * b + 1, 'xB'), { kind: 'parameter', parameterId: 41 + 10 * position, symbol: 'epsilon' }];
                return { id: 40 + 10 * position, name: `Pulses ${a}-${b}`, source: { nodeId: a, stateId: 10 * a + 1 }, target: { nodeId: b, stateId: 10 * b + 1 }, directionality: 'directed', enabled: true,
                    equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 10 * b + 1 }, bindings: [], mathJson: null },
                    parameters: [pulseParameter(41 + 10 * position, 'epsilon', 0.15)],
                    resets: [
                        { id: 42 + 10 * position, role: 'target', stateId: 10 * b + 1, when: { latex: 'c', mathJson: ['RisesThrough', 'xA', '1'] }, value: { latex: 'k', mathJson: ['Add', 'xB', 'epsilon'] }, bindings: reads },
                        { id: 43 + 10 * position, role: 'source', stateId: 10 * a + 1, when: { latex: 'c', mathJson: ['RisesThrough', 'xB', '1'] }, value: { latex: 'k', mathJson: ['Add', 'xA', 'epsilon'] }, bindings: reads }
                    ],
                    appearance: { color: '#d9b43c', offset: 0 } };
            }),
            runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize }], activeRunConfigurationId: 900
        };
        const firefliesEngine = await runRealEngine(executable, directory, fireflies, 'fireflies');
        assert.ok(firefliesEngine.resetsAtSubsteps?.eventList.some((event) => [42, 43, 52, 53, 62, 63].includes(event.resetId)), 'A pulse must fire in the engine run.');
        const firefliesFmuPath = join(directory, 'fireflies.fmu');
        await writeFile(firefliesFmuPath, await generateFmuPackage(fireflies, { modelName: 'firefliesFidelityFixture', engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false } }));
        const firefliesDriverPath = join(directory, 'driveFireflies.py');
        await writeFile(firefliesDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description, extract
from fmpy.fmi2 import FMU2Slave
path = ${JSON.stringify(firefliesFmuPath)}
names = ['Firefly 1.Excitation', 'Firefly 2.Excitation', 'Firefly 3.Excitation']
result = simulate_fmu(path, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize}, output=names)
rows = [dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]
description = read_model_description(path)
references = {variable.name: variable.valueReference for variable in description.modelVariables}
fmu = FMU2Slave(guid=description.guid, unzipDirectory=extract(path), modelIdentifier=description.coSimulation.modelIdentifier, instanceName='fireflies')
fmu.instantiate(); fmu.setupExperiment(startTime=0.0); fmu.enterInitializationMode(); fmu.exitInitializationMode()
time = 0.0
fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
saved = fmu.getFMUstate(); saved_time = time
for _ in range(8):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
first = fmu.getReal([references[name] for name in names])
fmu.setFMUstate(saved); time = saved_time
for _ in range(8):
    fmu.doStep(currentCommunicationPoint=time, communicationStepSize=${communicationStepSize}); time += ${communicationStepSize}
second = fmu.getReal([references[name] for name in names])
print(json.dumps({'rows': rows, 'first': first, 'second': second}))
`, 'utf8');
        const firefliesSimulation = await execute(python, [firefliesDriverPath]);
        assert.equal(firefliesSimulation.code, 0, `FMPy must simulate the fireflies FMU successfully: ${firefliesSimulation.stderr ?? ''}`);
        const firefliesRun = JSON.parse(firefliesSimulation.stdout.trim().split('\n').at(-1));
        let largestFirefliesDifference = 0;
        for (const sample of firefliesEngine.samples) {
            const row = firefliesRun.rows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
            assert.ok(row, `FMPy did not report a fireflies row at t=${sample.time}.`);
            for (const { stateId, value } of sample.states) {
                largestFirefliesDifference = Math.max(largestFirefliesDifference, Math.abs(row[`Firefly ${(stateId - 1) / 10}.Excitation`] - value) / Math.max(1, Math.abs(value)));
                comparisons += 1;
            }
        }
        assert.ok(largestFirefliesDifference < 1e-12, `The fireflies FMU should give the engine's numbers, differed by ${largestFirefliesDifference}.`);
        assert.deepEqual(firefliesRun.second, firefliesRun.first, 'A state captured before a flash and restored gives the same values after it.');
        console.log(`✓ FMU crossings: FMPy's simulation of fireflies pulsing as each rises through 1 matched the real engine (largest relative difference ${largestFirefliesDifference.toExponential(2)}), and a restore across a flash continued to the bit.`);

        // --- 8. Stiff (docs/proposals/integrators.md), and Runge–Kutta 4 and Adaptive (docs/proposals/oneCompilerEveryPlatform.md,
        // recommendation 9): an FMU under each takes each global step inside fmi2DoStep as the engine takes it -- the same stages, exact
        // Jacobian, error control and Updates, the controller's memory kept from one step to the next -- with the live parameter set by the host ---
        for (const run of [{ method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-10 } },
            { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'rungeKutta4', stepsPerGlobalStep: 2 },
            { method: 'dormandPrince54', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'tsit5', tolerance: { relative: 1e-8, absolute: 1e-10 } },
            { method: 'tsit5', stepsPerGlobalStep: 3 }]) {
            const stiffDocument = { ...document, runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize, ...run }], activeRunConfigurationId: 900 };
            const stiffEngine = await runRealEngine(executable, directory, document, `${run.method}${run.stepsPerGlobalStep ?? ''}`, run);
            assert.equal(stiffEngine.integration?.method, run.method, `The engine must run the fixture under ${run.method}.`);
            const stiffFmuBuffer = await generateFmuPackage(stiffDocument, {
                modelName: `${run.method}FidelityFixture`,
                engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
            });
            const stiffXml = Buffer.from(unzipSync(stiffFmuBuffer)['modelDescription.xml']).toString('utf8');
            assert.match(stiffXml, /canGetAndSetFMUstate="true"/, 'Under a whole-model method the solver\'s memory is in the captured state, so rollback is declared.');
            const stiffFmuPath = join(directory, `${run.method}${run.stepsPerGlobalStep ?? ''}.fmu`);
            await writeFile(stiffFmuPath, stiffFmuBuffer);
            const stiffDriverPath = join(directory, `drive${run.method}.py`);
            await writeFile(stiffDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu, read_model_description
md = read_model_description(${JSON.stringify(stiffFmuPath)})
names = [v.name for v in md.modelVariables]
result = simulate_fmu(${JSON.stringify(stiffFmuPath)}, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize},
    start_values={'k': 0.2}, output=[n for n in names if n != 'k'])
print(json.dumps([dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]))
`, 'utf8');
            const stiffSimulation = await execute(python, [stiffDriverPath]);
            assert.equal(stiffSimulation.code, 0, `FMPy must simulate the ${run.method} FMU successfully: ${stiffSimulation.stderr ?? ''}`);
            const stiffRows = JSON.parse(stiffSimulation.stdout.trim().split('\n').at(-1));
            let largest = 0;
            for (const sample of stiffEngine.samples) {
                const row = stiffRows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
                assert.ok(row, `FMPy did not report a ${run.method} row at t=${sample.time}.`);
                for (const { stateId, value } of sample.states) {
                    const fmuValue = row[stateNameByStateId[stateId]];
                    largest = Math.max(largest, Math.abs(fmuValue - value) / Math.max(1, Math.abs(value)));
                    comparisons += 1;
                }
            }
            assert.ok(largest < 1e-9, `The ${run.method} FMU should give the engine's numbers, differed by ${largest}.`);
            console.log(`✓ FMU ${run.method}: FMPy's simulation matched the real engine, largest relative difference ${largest.toExponential(2)}.`);
        }

        // --- 9. Every operation an equation can use (the hyperbolic functions and their inverses among them), as an FMU under Rodas4
        // and BDF: each function and its exact derivative written in C++ as the engine evaluates them ---
        const everyNames = { 11: 'Everything.X', 12: 'Everything.Y', 13: 'Everything.Z' };
        // And under Runge–Kutta 4 (small steps: the model is stiff) and Adaptive, its condition located as the engine locates it, the
        // conditions' latches kept from one global step to the next.
        for (const run of [{ method: 'rodas4', tolerance: { relative: 1e-8, absolute: 1e-10 } }, { method: 'bdf', tolerance: { relative: 1e-8, absolute: 1e-10 } },
            { method: 'rungeKutta4', stepsPerGlobalStep: 400 }, { method: 'tsit5', tolerance: { relative: 1e-8, absolute: 1e-10 } },
            { method: 'dormandPrince54', tolerance: { relative: 1e-8, absolute: 1e-10 } }]) {
            const every = everyOperationDocument();
            const everyEngine = await runRealEngine(executable, directory, every, `every${run.method}`, run);
            if (run.method === 'rodas4' || run.method === 'bdf') assert.equal(everyEngine.integration?.exactColumns, 3, 'Every column of the every-operation model is exact.');
            const everyFmuBuffer = await generateFmuPackage({ ...every, runConfigurations: [{ id: 900, globalTimeStep, outputInterval: communicationStepSize, ...run }], activeRunConfigurationId: 900 }, {
                modelName: `every${run.method}Fixture`,
                engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
            });
            const everyFmuPath = join(directory, `every${run.method}.fmu`);
            await writeFile(everyFmuPath, everyFmuBuffer);
            const everyDriverPath = join(directory, `driveEvery${run.method}.py`);
            await writeFile(everyDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(everyFmuPath)}, start_time=0.0, stop_time=${targetTime}, output_interval=${communicationStepSize},
    output=${JSON.stringify(Object.values(everyNames))})
print(json.dumps([dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]))
`, 'utf8');
            const everySimulation = await execute(python, [everyDriverPath]);
            assert.equal(everySimulation.code, 0, `FMPy must simulate the every-operation ${run.method} FMU: ${everySimulation.stderr ?? ''}`);
            const everyRows = JSON.parse(everySimulation.stdout.trim().split('\n').at(-1));
            let largest = 0;
            for (const sample of everyEngine.samples) {
                const row = everyRows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
                assert.ok(row, `FMPy did not report an every-operation ${run.method} row at t=${sample.time}.`);
                for (const { stateId, value } of sample.states) {
                    largest = Math.max(largest, Math.abs(row[everyNames[stateId]] - value) / Math.max(1, Math.abs(value)));
                    comparisons += 1;
                }
            }
            assert.ok(largest < 1e-9, `The every-operation ${run.method} FMU should give the engine's numbers, differed by ${largest}.`);
            console.log(`✓ FMU every operation, ${run.method}: FMPy's simulation matched the real engine, largest relative difference ${largest.toExponential(2)}.`);
        }

        // --- 10. A node that is a C++ program in the older format (docs/proposals/oneCompilerEveryPlatform.md, recommendation 12), under
        // Euler, node by node, in FMI 2.0 and 3.0: called as the engine calls it, at every substep with another node's state, its own, a
        // parameter the host sets and the time, its initialOutputs at the start; to the bit. It keeps state no FMU state carries, so
        // rollback is declined, as for a term program in the older format ---
        {
            const olderDocument = olderNodeProgramDocument();
            const olderEngineDocument = structuredClone(olderDocument);
            olderEngineDocument.sharedParameters[0].value = 2.5;
            const olderEngine = await runRealEngine(executable, directory, olderEngineDocument, 'olderNodeProgram', {
                targetTime: 2, globalTimeStep: 0.05, outputInterval: 0.05,
                providers: { executionMode: 'inProcess', cpp: { sdkPath: join(import.meta.dirname, '..', '..', 'engine') } }
            });
            for (const fmiVersion of ['2.0', '3.0']) {
                const olderFmu = await generateFmuPackage(olderDocument, {
                    modelName: 'olderNodeProgram', fmiVersion,
                    engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
                });
                const olderXml = Buffer.from(unzipSync(olderFmu)['modelDescription.xml']).toString('utf8');
                assert.match(olderXml, /canGetAndSetFMU[sS]tate="false"/, 'An FMU with a node program in the older format declines rollback.');
                assert.match(olderXml, /name="gain"[^>]*causality="input"/, 'The node program\'s live shared parameter is an input of the FMU.');
                const olderFmuPath = join(directory, `olderNodeProgram${fmiVersion}.fmu`);
                await writeFile(olderFmuPath, olderFmu);
                const olderDriverPath = join(directory, `driveOlderNodeProgram${fmiVersion}.py`);
                await writeFile(olderDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(olderFmuPath)}, start_time=0.0, stop_time=2.0, output_interval=0.05, start_values={'gain': 2.5},
    output=${JSON.stringify(Object.values(olderStateNames))})
print(json.dumps([dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]))
`, 'utf8');
                const olderSimulation = await execute(python, [olderDriverPath]);
                assert.equal(olderSimulation.code, 0, `FMPy must simulate the FMI ${fmiVersion} FMU with a node program in the older format.`);
                const olderRows = JSON.parse(olderSimulation.stdout.trim().split('\n').at(-1));
                for (const sample of olderEngine.samples) {
                    const row = olderRows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
                    assert.ok(row, `FMPy did not report an older-node-program row at t=${sample.time}.`);
                    for (const { stateId, value } of sample.states) {
                        assert.ok(Object.is(row[olderStateNames[stateId]], value),
                            `FMI ${fmiVersion}, ${olderStateNames[stateId]} at t=${sample.time}: FMU ${row[olderStateNames[stateId]]}, engine ${value}.`);
                        comparisons += 1;
                    }
                }
                console.log(`✓ FMU (FMI ${fmiVersion}) with a C++ node program in the older format: FMPy's simulation equals the engine's to the bit across ${olderEngine.samples.length} samples, initial output included; rollback declined.`);
            }
        }

        // --- 11. Programs in the current format under every method an FMU writes (docs/proposals/oneCompilerEveryPlatform.md,
        // recommendation 10), in FMI 2.0 and 3.0, as code export writes them (tests/engine/programExportFidelity.mjs, whose models these
        // are): evaluated at every stage, advanced after every step the method accepts, their clocks and Updates at each global step's
        // end -- the PID example (a node's program with a clock, a random sensor and an Update), a latching thermostat (memory advanced
        // every substep) and a two-way relationship whose program remembers and sets itself up in initialize(); and a program that
        // refuses a negative amount, whose refusals Adaptive's FMU rejects as the engine does. Within a few units in the last place, but
        // under Stiff and BDF, where a program term's Jacobian is a finite difference and a last-bit difference moves the steps the error
        // control takes, within the reach of the tolerance, as code export's check allows ---
        {
            const configurationOf = (model) => model.runConfigurations.find((item) => item.id === model.activeRunConfigurationId);
            const cases = programMethods.flatMap((settings) => [['PID', pidModel('cpp', pidCpp)], ['thermostat', latched('cpp')], ['fouling', fouled('cpp')]]
                .map(([name, model]) => [`${name}, ${settings.method}`, { ...model, runConfigurations: [{ ...configurationOf(model), ...settings }] }]));
            cases.push(['refusing decay, dormandPrince54', decaying('cpp')]);
            for (const [label, model] of cases) {
                const { globalTimeStep: step, outputInterval, method, tolerance, stepsPerGlobalStep } = configurationOf(model);
                const time = model.exportDefaultTargetTime;
                const programEngine = await runRealEngine(executable, directory, model, 'programs', {
                    targetTime: time, globalTimeStep: step, outputInterval, execution: { backend: 'serial' },
                    providers: { cpp: { sdkPath: join(import.meta.dirname, '..', '..', 'engine') } },
                    ...(method ? { method } : {}), ...(tolerance ? { tolerance } : {}), ...(stepsPerGlobalStep ? { stepsPerGlobalStep } : {})
                });
                const names = Object.fromEntries(model.nodes.flatMap((node) => node.states.map((state) => [state.id, `${node.name}.${state.name}`])));
                const bound = method === 'rodas4' || method === 'rodas5p' || method === 'bdf' ? 1e-6 : 1e-12;
                for (const fmiVersion of ['2.0', '3.0']) {
                    const programFmu = await generateFmuPackage(model, {
                        modelName: 'programs', fmiVersion, engineOptions: { applicationPath: join(import.meta.dirname, '..', '..'), resourcesPath: '', packaged: false }
                    });
                    const programFmuPath = join(directory, `programs${fmiVersion}.fmu`);
                    await writeFile(programFmuPath, programFmu);
                    const programDriverPath = join(directory, 'drivePrograms.py');
                    await writeFile(programDriverPath, `
import json
${fmpyPlatforms}
from fmpy import simulate_fmu
result = simulate_fmu(${JSON.stringify(programFmuPath)}, start_time=0.0, stop_time=${time}, output_interval=${outputInterval}, output=${JSON.stringify(Object.values(names))})
print(json.dumps([dict(zip(result.dtype.names, [float(v) for v in row])) for row in result]))
`, 'utf8');
                    const programSimulation = await execute(python, [programDriverPath]);
                    assert.equal(programSimulation.code, 0, `FMPy must simulate the FMI ${fmiVersion} FMU of ${label}.`);
                    const programRows = JSON.parse(programSimulation.stdout.trim().split('\n').at(-1));
                    let largest = 0;
                    for (const sample of programEngine.samples) {
                        const row = programRows.find((candidate) => Math.abs(candidate.time - sample.time) < 1e-6);
                        assert.ok(row, `FMPy gave no row of ${label} at t=${sample.time}.`);
                        for (const { stateId, value } of sample.states) {
                            largest = Math.max(largest, Math.abs(row[names[stateId]] - value) / Math.max(1, Math.abs(value)));
                            comparisons += 1;
                        }
                    }
                    assert.ok(largest <= bound, `The FMI ${fmiVersion} FMU of ${label} should give the engine's numbers; it differs by ${largest}.`);
                    console.log(`✓ FMU (FMI ${fmiVersion}) with programs in the current format, ${label}: FMPy's simulation matched the engine, largest relative difference ${largest.toExponential(2)}.`);
                }
            }
        }

        console.log(`✓ FMU export fidelity: FMPy's simulation of the real .fmu matched the real engine across ${comparisons} state/time comparisons.`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
