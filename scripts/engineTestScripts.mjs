// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// The scripts that test the engine by running it, in the order npm run test:engine runs them (scripts/testEngine.mjs), after ctest. The
// coverage run (scripts/engineCoverage.mjs) runs the same list against the coverage build, so a script added here is measured too.
// withEngine: the script is given the engine executable's path; the others start what they test themselves.
// withWebEngine: the script also needs a built web engine (npm run build:web:threads or build:web), whose answers it compares with the
// desktop engine's; where none is built it is skipped, and the run says so.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { rootDirectory, run } from './developmentEnvironment.mjs';

const withEngine = true;
const withWebEngine = 'web';
export const engineTestScripts = [
    ['tests/engine/engineCompatibility.mjs', withEngine],
    ['tests/engine/inspectCliContract.mjs', withEngine],
    ['tests/engine/portableCommandLine.mjs', withEngine],
    ['tests/engine/resultCsvParity.mjs', withEngine],
    ['tests/engine/fmuBuildCommand.mjs', withEngine],
    ['tests/engine/batchRuns.mjs', withEngine],
    ['tests/engine/untrustedInputs.mjs', withEngine],
    ['tests/engine/documentPreparation.mjs', withEngine],
    ['tests/engine/toolchainCommands.mjs', withEngine],
    ['tests/engine/projectCatParity.mjs', withEngine],
    ['tests/engine/fmuResolution.mjs', withEngine],
    ['tests/engine/numericalRegression.mjs', withEngine],
    ['tests/engine/exampleDigests.mjs', withEngine],
    ['tests/engine/growthRates.mjs', withEngine],
    ['tests/engine/resultDecoding.mjs', withEngine],
    ['tests/engine/engineInputCompression.mjs', withEngine],
    ['tests/engine/fileForms.mjs', withEngine],
    ['tests/engine/crossChunkValidation.mjs', withEngine],
    ['tests/engine/chunkedFit.mjs', withEngine],
    ['tests/engine/checkpointBudget.mjs', withEngine],
    ['tests/engine/edgeDirectionalityContract.mjs', withEngine],
    ['tests/engine/edgeNullStateIdContract.mjs', withEngine],
    ['tests/engine/disabledEntityContract.mjs', withEngine],
    ['tests/engine/logisticsPortNetwork.mjs', withEngine],
    ['tests/engine/fmiModelExchangeImport.mjs', withEngine],
    ['tests/engine/fmiModelExchangeEvents.mjs', withEngine],
    ['tests/engine/fmiModelExchangeJacobians.mjs', withEngine],
    ['tests/engine/fmiModelExchangeExport.mjs', withEngine],
    ['tests/engine/fmiModelExchangeExportEvents.mjs', withEngine],
    ['tests/engine/modelExchangeLoops.mjs', withEngine],
    ['tests/engine/algebraicConstraints.mjs', withEngine],
    ['tests/engine/constraintExport.mjs', withEngine],
    ['tests/engine/acausalLibrary.mjs', withEngine],
    ['tests/engine/constraintExamples.mjs', withEngine],
    ['tests/engine/timeBindingContract.mjs', withEngine],
    ['tests/engine/wholeModelIntegration.mjs', withEngine],
    ['tests/engine/toleranceBeyondPrecision.mjs', withEngine],
    ['tests/engine/eventLocation.mjs', withEngine],
    ['tests/engine/resets.mjs', withEngine],
    ['tests/engine/relationshipResets.mjs', withEngine],
    ['tests/engine/resetCrossings.mjs', withEngine],
    ['tests/engine/equalityTolerance.mjs', withEngine],
    ['tests/engine/assistantResets.mjs', withEngine],
    ['tests/engine/relationshipArrays.mjs', withEngine],
    ['tests/engine/arrayPrograms.mjs', withEngine],
    ['tests/engine/componentArrays.mjs', withEngine],
    ['tests/engine/arrayParts.mjs', withEngine],
    ['tests/engine/spikingNeuronNetwork.mjs', withEngine],
    ['tests/engine/differentialFuzz.mjs', withEngine],
    ['tests/engine/groupParameters.mjs', withEngine],
    ['tests/engine/exactJacobian.mjs', withEngine],
    ['tests/engine/outputSampling.mjs', withEngine],
    ['tests/engine/growingResults.mjs', withEngine],
    ['tests/engine/programWarnings.mjs', withEngine],
    ['tests/engine/programSdkV2.mjs', withEngine],
    ['tests/engine/programExportFidelity.mjs', withEngine],
    ['tests/engine/inProcessProviderLoading.mjs', withEngine],
    ['tests/engine/programOutputIndex.mjs', withEngine],
    ['tests/engine/nodeProgramSettings.mjs', withEngine],
    ['tests/engine/programProcessTree.mjs', withEngine],
    ['tests/engine/programBuildCache.mjs', withEngine],
    ['tests/engine/zigToolchain.mjs', withEngine],
    ['tests/engine/everyPlatformExport.mjs', withEngine],
    ['tests/engine/algebraicSnapshotContract.mjs', withEngine],
    ['tests/engine/ringSettling.mjs', withEngine],
    ['tests/engine/solvedRings.mjs', withEngine],
    ['tests/engine/indexReduction.mjs', withEngine],
    ['tests/engine/derivedChains.mjs', withEngine],
    ['tests/engine/derivedExport.mjs', withEngine],
    ['tests/engine/constraintFourthReview.mjs', withEngine],
    ['tests/engine/constraintFifthReview.mjs', withEngine],
    ['tests/engine/instantSolveRounding.mjs'],
    ['tests/engine/updateChainAcrossNodes.mjs', withEngine],
    ['tests/engine/updateTiming.mjs', withEngine],
    ['tests/engine/lateReads.mjs', withEngine],
    ['tests/engine/continuousTimeDrift.mjs', withEngine],
    ['tests/engine/causalInferenceCommitAndRun.mjs', withEngine],
    ['tests/engine/postRunStabilityDiagnostics.mjs', withEngine],
    ['tests/engine/duringRunStabilityMonitoring.mjs', withEngine],
    ['tests/engine/verletCouplingStability.mjs', withEngine],
    ['tests/engine/pidTemplates.mjs', withEngine],
    ['tests/engine/parameterWaveforms.mjs', withEngine],
    ['tests/engine/thermalLinks.mjs', withEngine],
    ['tests/engine/startPaused.mjs', withEngine],
    ['tests/engine/heldPause.mjs', withEngine],
    ['tests/engine/fitProgress.mjs', withEngine],
    ['tests/engine/tankCalibrationExample.mjs', withEngine],
    ['tests/engine/convectionLoopControlExample.mjs', withEngine],
    ['tests/engine/objectiveFit.mjs', withEngine],
    ['tests/engine/tuningGradients.mjs', withEngine],
    ['tests/engine/objectiveProgram.mjs', withEngine],
    ['tests/engine/programGradients.mjs', withEngine],
    ['tests/engine/updateGradients.mjs', withEngine],
    ['tests/engine/dataLogReplay.mjs', withEngine],
    ['tests/engine/engineSession.mjs', withEngine],
    ['tests/engine/liveTwin.mjs', withEngine],
    ['tests/engine/liveTwinMqtt.mjs', withEngine],
    ['tests/engine/liveTwinPush.mjs', withEngine],
    ['tests/engine/liveTwinPushNetwork.mjs', withEngine],
    ['tests/engine/opcuaSource.mjs'],
    ['tests/engine/modbusSource.mjs'],
    ['tests/engine/bacnetSource.mjs'],
    ['tests/engine/twinDemoDevices.mjs'],
    ['tests/engine/twinSetup.mjs', withEngine],
    ['tests/engine/twinModelChange.mjs', withEngine],
    ['tests/engine/houseTwin.mjs', withEngine],
    ['tests/engine/twinRecord.mjs', withEngine],
    ['tests/engine/motorTwin.mjs', withEngine],
    ['tests/engine/liveTwinTimingFromReadings.mjs', withEngine],
    ['tests/engine/twinInputForecast.mjs', withEngine],
    ['tests/engine/liveTwinOpcUa.mjs', withEngine],
    ['tests/engine/liveTwinModbus.mjs', withEngine],
    ['tests/engine/liveTwinBacnet.mjs', withEngine],
    ['tests/engine/labTrial.mjs', withEngine],
    ['tests/engine/windowCorrections.mjs', withEngine],
    ['tests/engine/windowInputCorrections.mjs', withEngine],
    ['tests/engine/windowRefit.mjs', withEngine],
    ['tests/engine/windowEstimator.mjs', withEngine],
    ['tests/engine/interventionRecord.mjs', withEngine],
    ['tests/engine/handSteeredReplay.mjs', withEngine],
    ['tests/engine/parameterHistory.mjs', withEngine],
    ['tests/engine/metisStdoutIsolation.mjs', withEngine],
    ['scripts/checkNodeProviderExample.mjs'],
    ['tests/engine/programRewrites.mjs', withEngine],
    ['tests/engine/fittedParts.mjs', withEngine],
    ['tests/engine/fittedLowering.mjs', withEngine],
    ['tests/engine/pythonEnvironmentPath.mjs', withEngine],
    ['tests/engine/fitTable.mjs', withEngine],
    ['tests/engine/fittedBench.mjs', withEngine],
    ['tests/engine/writeInCpp.mjs', withEngine],
    ['tests/engine/webCheckProgram.mjs', withWebEngine],
    ['tests/engine/programTest.mjs', withWebEngine],
    ['tests/engine/programDescription.mjs', withWebEngine],
    ['tests/engine/programTemplates.mjs', withWebEngine],
    ['tests/engine/webAlgebraicConstraints.mjs', withWebEngine],
    ['tests/engine/webFmuRefusal.mjs', withWebEngine],
].map(([script, engine = false]) => ({ script, withEngine: Boolean(engine), withWebEngine: engine === withWebEngine }));

// The web engine a withWebEngine script finds itself (the threads build first), or null if neither is built.
export function builtWebEngine() {
    return ['engineWebThreads', 'engineWeb'].map((directory) => join(rootDirectory, 'out', directory, 'konjugateEngine.js')).find(existsSync) ?? null;
}

// Runs every script in turn against `executable`; the first to fail stops the run, as each await run() did before, unless keepGoing,
// when each failure is collected and the rest still run (a coverage run measures what ran, whatever failed).
export async function runEngineTestScripts(executable, { keepGoing = false, env } = {}) {
    const failed = [];
    const webEngine = builtWebEngine();
    for (const { script, withEngine: needsEngine, withWebEngine: needsWebEngine } of engineTestScripts) {
        if (needsWebEngine && !webEngine) {
            console.log(`Skipped ${script}: it compares the web engine with the desktop engine, and no web engine is built (npm run build:web:threads).`);
            continue;
        }
        try {
            await run(process.execPath, [join(rootDirectory, script), ...(needsEngine ? [executable] : [])], env ? { env } : undefined);
        } catch (error) {
            if (!keepGoing) throw error;
            failed.push(script);
        }
    }
    return failed;
}
