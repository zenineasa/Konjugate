/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Orchestrates a Konjugate model's export as a real, compiled FMI 2.0 or FMI 3.0 Co-Simulation FMU:
// generates the model's C++ source and modelDescription.xml (src/fmiCodeGen.mjs plus the XML
// builders below), asks the engine binary to compile it into a shared library (its generic
// `buildSharedLibrary` command -- see engine/src/main.cpp -- linked against engine/src/fmiGlue.cpp
// or engine/src/fmi3Glue.cpp, the FMI C API implementations), and zips the result into one .fmu (fflate's zipSync, the same library already
// used for .kja/.kjp packages in src/packageArchive.mjs). See docs/codeExport.md.

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { zipSync, unzipSync } from 'fflate';
import { binaryArchitectures, binaryDirectoryCandidates, fmiArchitecture } from './fmiBinary.mjs';
import { generateFmiModel } from './fmiCodeGen.mjs';
import { generateFmiModelExchangeModel } from './fmiModelExchangeCodeGen.mjs';
import { LocalizedError } from './i18n.mjs';
import { fmiAttributes } from './ownership.mjs';
import { cppProviderSdkPath, resolveEnginePath, runEngine } from './engineAdapter.mjs';
import { isZig } from './konjugateCompiler.mjs';
import { everyPlatformTargets } from './everyPlatformTargets.mjs';

function escapeXml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// An output, and a local (a state a model with ports offers to be observed, docs/proposals/rootPorts.md), starts exactly at its value.
const exactStart = (variable) => variable.causality === 'output' || variable.causality === 'local';
// The variables in value reference order: a model without ports has its states then its parameters, already in that order.
const inValueReferenceOrder = (variables) => [...variables].sort((a, b) => a.valueReference - b.valueReference);

function scalarVariablesXml(variables) {
    // causality="output" defaults to initial="calculated", which the standard forbids from
    // carrying a start value -- confirmed against a real validator (FMPy), not assumed.
    // causality="input"/"parameter" variables carry no initial attribute at all (the standard
    // forbids that combination too); their start is just their default before a host ever calls
    // fmi2SetReal. Units aren't emitted: Konjugate's own unit strings are free-form author text,
    // not the SI-exponent decomposition FMI's <UnitDefinitions> requires a referenced unit name to
    // resolve to -- declaring them properly is a real, separate scope item, not something to
    // fake with an undeclared unit= attribute (which a validator correctly rejects).
    return variables.map((variable) => (
        `        <ScalarVariable name="${escapeXml(variable.name)}" valueReference="${variable.valueReference}" causality="${variable.causality}" variability="${variable.variability}"${exactStart(variable) ? ' initial="exact"' : ''}>\n`
        + `            <Real start="${variable.start}"/>\n`
        + `        </ScalarVariable>`
    )).join('\n');
}

// The FMI versions an export can be made for; FMI 2.0 is the default, as the export dialog offers it first.
export const fmiVersions = ['2.0', '3.0'];

function checkedFmiVersion(fmiVersion) {
    if (!fmiVersions.includes(fmiVersion)) throw new Error(`Konjugate exports FMI 2.0 or FMI 3.0 FMUs, not FMI ${fmiVersion}.`); // i18n-ignore: the app offers only FMI 2.0 and 3.0: a bug if a person ever meets it
    return fmiVersion;
}

// Platform directory naming follows each FMI standard's own convention. FMI 2.0's (win32/win64/
// linux32/linux64/darwin32/darwin64) predates Apple Silicon, so arm64 is folded into the 64-bit
// bucket like most real-world FMU exporters do, rather than inventing a nonstandard directory name.
// FMI 3.0 names a platform tuple, architecture then operating system (aarch64-darwin, x86_64-linux,
// x86_64-windows, ...; FMI 3.0 section 2.5.1.4), as src/fmiBinary.mjs reads it on import.
// FMI 2.0 names a binary's folder by system and bitness only, and its win64 and linux64 mean x86-64: a binary for an ARM processor on
// Windows or Linux goes under its FMI 3.0 platform tuple (aarch64-linux), where the FMI Reference FMUs put theirs and Konjugate's importer
// looks (FMI review #7). A Mac's darwin64 holds a binary for either processor, as hosts expect, and merging two makes it universal.
export function platformDirectory(fmiVersion = '2.0', { platform = process.platform, arch = process.arch } = {}) {
    if (fmiVersion === '3.0') return binaryDirectoryCandidates('3.0', { platform, arch })[0];
    const architecture = fmiArchitecture(arch);
    const bitness = architecture === 'x86' || architecture === 'arm' ? '32' : '64';
    if (platform === 'darwin') return `darwin${bitness}`;
    if (architecture === 'aarch64' || architecture === 'arm') return binaryDirectoryCandidates('3.0', { platform, arch })[0];
    return platform === 'win32' ? `win${bitness}` : `linux${bitness}`;
}

// Every binaries/ folder an export of this platform puts its binary in: platformDirectory's, and on an Apple Silicon Mac an FMI 2.0 export's
// binary under aarch64-darwin too, the FMI 3.0 tuple, where fmusim (fmi-rs) looks on an arm64 Mac while FMPy and others read darwin64.
// Konjugate's importer (src/fmiBinary.mjs) takes darwin64 first, and a merge keeps aarch64-darwin beside a universal darwin64.
export function platformDirectories(fmiVersion = '2.0', { platform = process.platform, arch = process.arch } = {}) {
    const directory = platformDirectory(fmiVersion, { platform, arch });
    return fmiVersion !== '3.0' && platform === 'darwin' && fmiArchitecture(arch) === 'aarch64'
        ? [directory, binaryDirectoryCandidates('3.0', { platform, arch })[0]] : [directory];
}

export function libraryExtension(platform = process.platform) {
    if (platform === 'win32') return '.dll';
    if (platform === 'darwin') return '.dylib';
    return '.so';
}

// What an Every platform export builds for: src/everyPlatformTargets.mjs (a module of its own, which the release check's summary reads
// without the export's imports).
export { everyPlatformTargets };

// The targets an Every platform export builds, and those it leaves out and why: without the macOS headers (shipDarwinHeaders, the packed
// Zig's descriptor), Zig cannot build for macOS, so the macOS binary is left out, unless this computer is a Mac whose own compiler builds
// its own processor's binary. `darwinHeaders`: whether the packed Zig carries them; `nativeCompiler`: this computer's compiler is chosen.
export function everyPlatformPlan({ darwinHeaders = true, nativeCompiler = false, platform = process.platform, arch = process.arch } = {}) {
    const targets = [];
    const leftOut = [];
    for (const target of everyPlatformTargets) {
        const here = target.platform === platform && target.arch === arch;
        if (target.platform === 'darwin' && !darwinHeaders && !(here && nativeCompiler)) leftOut.push({ ...target, reason: 'noMacHeaders' });
        else targets.push(target);
    }
    return { targets, leftOut };
}

// Deterministic, not random: two exports of the identical document (generated C++ is
// platform-independent -- fmiCodeGen.mjs never branches on process.platform/arch) must land on the
// same GUID no matter which machine or platform runs the export, since that's exactly what lets
// mergeFmuPackages() below verify that a set of single-platform .fmu files are genuinely exports of
// the same model before combining their binaries into one multi-platform .fmu. Formatted to look
// like the RFC4122 GUIDs FMI tooling expects, but derived from a SHA-256 of the model's own
// identity rather than randomUUID().
// An FMI 3.0 export's instantiationToken is made the same way from its own source (which differs from
// the FMI 2.0 one by the constants appended below), so the two exports of a model never share an
// identity: Konjugate's own FMU installs are keyed by it.
function deterministicGuid(modelIdentifier, source) {
    const digest = createHash('sha256').update(modelIdentifier).update('\n').update(source).digest('hex');
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
}

// The run a host starts with (FMI 2.0 section 2.2.5, FMI 3.0.2 section 2.4.5): from 0, to the run's end when the export knows it,
// in communication steps of the model's output interval (a whole number of its global step, so every step is one the FMU takes
// as the engine does, and a host's samples are Konjugate's). docs/proposals/fmuImportWorkflow.md, stage 7.
// The log categories the glue reports through (engine/src/*Glue.cpp): every refusal under logStatusError, and in Model Exchange a call
// returning Discard (an evaluation the model refuses, which a host retries with a shorter step) under logStatusDiscard.
function logCategoriesXml(modelExchange) {
    return `    <LogCategories>
        <Category name="logStatusError" description="A call the FMU refuses, and why."/>
${modelExchange ? '        <Category name="logStatusDiscard" description="An evaluation the model refuses (fmiDiscard), and why: a shorter step may pass."/>\n' : ''}    </LogCategories>
`;
}

function defaultExperimentXml(defaultExperiment) {
    if (!defaultExperiment) return '';
    const attributes = [['startTime', defaultExperiment.startTime], ['stopTime', defaultExperiment.stopTime], ['stepSize', defaultExperiment.stepSize]]
        .filter(([, value]) => Number.isFinite(value)).map(([name, value]) => ` ${name}="${value}"`).join('');
    return `    <DefaultExperiment${attributes}/>\n`;
}

// `globalTimeStep`, when given, is said in a Konjugate vendor annotation (FMI 2.0.4 §2.2.6, <VendorAnnotations>): FMI 2.0 has no
// fixedInternalStepSize, and the export refuses a communication step that is not a whole number of it, so a host (Konjugate's Run
// dialog) can warn before a run, as FMI 3.0's attribute lets it (FMI review #4). The element inside <Tool> is named <Konjugate>: released
// versions wrote <CoSimulation>, which VDMCheck 2 reads as the standard's own element and fails ("Field not found"); src/fmiModelDescription.mjs
// reads both.
// `sourceFiles`, when the FMU carries its sources (fmuSourceEntries): the files to compile, listed in <CoSimulation><SourceFiles> (FMI 2.0.4
// §4.3.1), relative to sources/.
export function modelDescriptionXml({ modelName, guid, modelIdentifier, stateVariables, parameterVariables, supportsStateCapture, ownership = null, defaultExperiment = null, globalTimeStep = null, sourceFiles = null }) {
    const rollback = supportsStateCapture ? 'true' : 'false';
    // The project's author, copyright and license (docs/proposals/modelOwnership.md), as the attributes FMI has for exactly these.
    const rights = Object.entries(fmiAttributes(ownership)).map(([name, value]) => ` ${name}="${escapeXml(value.replace(/[\r\n]+/g, ' '))}"`).join('');
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="${escapeXml(modelName)}" guid="${guid}"${rights} generationTool="Konjugate">
    <CoSimulation modelIdentifier="${escapeXml(modelIdentifier)}" canHandleVariableCommunicationStepSize="true"
        canGetAndSetFMUstate="${rollback}" canSerializeFMUstate="${rollback}" providesDirectionalDerivative="false"${sourceFiles ? `>
        <SourceFiles>
${sourceFiles.map((file) => `            <File name="${escapeXml(file)}"/>`).join('\n')}
        </SourceFiles>
    </CoSimulation>` : '/>'}
${defaultExperimentXml(defaultExperiment)}${Number.isFinite(globalTimeStep) ? `    <VendorAnnotations>
        <Tool name="Konjugate">
            <Konjugate fixedInternalStepSize="${globalTimeStep}"/>
        </Tool>
    </VendorAnnotations>
` : ''}    <ModelVariables>
${scalarVariablesXml(inValueReferenceOrder([...stateVariables, ...parameterVariables]))}
    </ModelVariables>
    <ModelStructure>
        <Outputs>
${inValueReferenceOrder([...stateVariables, ...parameterVariables]).map((variable, index) => (variable.causality === 'output' ? `            <Unknown index="${index + 1}"/>` : null)).filter(Boolean).join('\n')}
        </Outputs>
    </ModelStructure>
</fmiModelDescription>
`;
}

// FMI 3.0 (FMI 3.0 section 2.4): the variables are typed elements (<Float64>) rather than FMI 2.0's
// <ScalarVariable><Real/>, with the same causality, variability, initial and start as the FMI 2.0
// export writes, and the same value references. FMI 3.0 also asks for exactly one independent
// variable (section 2.4.7.4), "time", which takes the value reference after the model's last one so
// every other value reference stays the FMI 2.0 export's. Units are declared: FMI 3.0's <Unit> needs
// only a name (its <BaseUnit> SI decomposition is optional, section 2.4.3), so each of the model's
// unit strings is declared as written, and the variables refer to it.
function float64VariablesXml(variables) {
    return variables.map((variable) => ( // i18n-ignore: the modelDescription.xml an export writes
        `        <Float64 name="${escapeXml(variable.name)}" valueReference="${variable.valueReference}" causality="${variable.causality}" variability="${variable.variability}"`
        + `${exactStart(variable) ? ' initial="exact"' : ''}${variable.unit ? ` unit="${escapeXml(variable.unit)}"` : ''} start="${variable.start}"/>`
    )).join('\n');
}

export function modelDescription3Xml({
    modelName, instantiationToken, modelIdentifier, stateVariables, parameterVariables, supportsStateCapture, globalTimeStep, timeValueReference, ownership = null,
    defaultExperiment = null
}) {
    const rollback = supportsStateCapture ? 'true' : 'false';
    const rights = Object.entries(fmiAttributes(ownership)).map(([name, value]) => ` ${name}="${escapeXml(value.replace(/[\r\n]+/g, ' '))}"`).join('');
    const variables = inValueReferenceOrder([...stateVariables, ...parameterVariables]);
    const units = [...new Set(['s', ...variables.map((variable) => variable.unit).filter(Boolean)])];
    // No Event Mode, no early return, no intermediate update: fmi3DoStep (engine/src/fmi3Glue.cpp)
    // always takes the whole communication step (FMI 3.0 section 4.2). fixedInternalStepSize is the
    // model's global step, of which a communication step must be a whole number. The outputs are the
    // states, each with initial="exact" as in the FMI 2.0 export, so none is an <InitialUnknown>
    // (FMI 3.0 section 2.4.8: those are the outputs with initial "approx" or "calculated").
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="3.0" modelName="${escapeXml(modelName)}" instantiationToken="${instantiationToken}"${rights} generationTool="Konjugate">
    <CoSimulation modelIdentifier="${escapeXml(modelIdentifier)}" canHandleVariableCommunicationStepSize="true" fixedInternalStepSize="${globalTimeStep}"
        canGetAndSetFMUState="${rollback}" canSerializeFMUState="${rollback}" providesDirectionalDerivatives="false" providesAdjointDerivatives="false"
        hasEventMode="false" mightReturnEarlyFromDoStep="false" canReturnEarlyAfterIntermediateUpdate="false" providesIntermediateUpdate="false"/>
    <UnitDefinitions>
${units.map((unit) => `        <Unit name="${escapeXml(unit)}"/>`).join('\n')}
    </UnitDefinitions>
${logCategoriesXml(false)}${defaultExperimentXml(defaultExperiment)}    <ModelVariables>
        <Float64 name="time" valueReference="${timeValueReference}" causality="independent" variability="continuous" unit="s" description="Simulation time"/>
${float64VariablesXml(variables)}
    </ModelVariables>
    <ModelStructure>
${variables.filter((variable) => variable.causality === 'output').map((variable) => `        <Output valueReference="${variable.valueReference}"/>`).join('\n')}
    </ModelStructure>
</fmiModelDescription>
`;
}

// ---- Model Exchange (docs/proposals/modelExchange.md, Export) -----------------------------------------------------------------------
// The same variables, value references, ownership and default experiment as the Co-Simulation export's, under <ModelExchange>: the
// integrated states continuous (each with its derivative variable, after the parameters, and after "time" in FMI 3.0), every other state
// discrete, the event indicators counted (FMI 2.0) or declared (FMI 3.0), each derivative's dependencies from the Jacobian's structure,
// directional derivatives declared only when every column is exact. The host integrates, so no fixed step is declared: the global step's
// Updates are time events, said in FMI 2.0 in a vendor annotation as the Co-Simulation export says its step (<Konjugate globalTimeStep>,
// named for Konjugate as the Co-Simulation one is, for VDMCheck 2).
function modelExchangeVendorXml(globalTimeStep) {
    return Number.isFinite(globalTimeStep) ? `    <VendorAnnotations>
        <Tool name="Konjugate">
            <Konjugate globalTimeStep="${globalTimeStep}"/>
        </Tool>
    </VendorAnnotations>
` : '';
}

export function modelDescriptionModelExchangeXml({
    modelName, guid, modelIdentifier, stateVariables, parameterVariables, derivativeVariables, indicatorCount, dependencies, providesDirectionalDerivatives,
    supportsStateCapture, ownership = null, defaultExperiment = null, globalTimeStep = null, sourceFiles = null, needsCompletedIntegratorStep = false
}) {
    const rollback = supportsStateCapture ? 'true' : 'false';
    const rights = Object.entries(fmiAttributes(ownership)).map(([name, value]) => ` ${name}="${escapeXml(value.replace(/[\r\n]+/g, ' '))}"`).join('');
    const variables = inValueReferenceOrder([...stateVariables, ...parameterVariables]);
    // FMI 2.0 refers to a variable by its place in <ModelVariables>, from 1.
    const indexOf = new Map(variables.map((variable, index) => [variable.valueReference, index + 1]));
    derivativeVariables.forEach((variable, position) => indexOf.set(variable.valueReference, variables.length + position + 1));
    const derivativesXml = derivativeVariables.map((variable) => (
        `        <ScalarVariable name="${escapeXml(variable.name)}" valueReference="${variable.valueReference}" causality="local" variability="continuous">\n`
        + `            <Real derivative="${indexOf.get(variable.state.valueReference)}"/>\n`
        + '        </ScalarVariable>'
    )).join('\n');
    const dependencyAttribute = (list) => (list ? ` dependencies="${list.map((reference) => indexOf.get(reference)).join(' ')}"` : '');
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="${escapeXml(modelName)}" guid="${guid}"${rights} generationTool="Konjugate" numberOfEventIndicators="${indicatorCount}">
    <ModelExchange modelIdentifier="${escapeXml(modelIdentifier)}" completedIntegratorStepNotNeeded="${needsCompletedIntegratorStep ? 'false' : 'true'}"
        canGetAndSetFMUstate="${rollback}" canSerializeFMUstate="${rollback}" providesDirectionalDerivative="${providesDirectionalDerivatives ? 'true' : 'false'}"${sourceFiles ? `>
        <SourceFiles>
${sourceFiles.map((file) => `            <File name="${escapeXml(file)}"/>`).join('\n')}
        </SourceFiles>
    </ModelExchange>` : '/>'}
${logCategoriesXml(true)}${defaultExperimentXml(defaultExperiment)}${modelExchangeVendorXml(globalTimeStep)}    <ModelVariables>
${[scalarVariablesXml(variables), derivativesXml].filter(Boolean).join('\n')}
    </ModelVariables>
    <ModelStructure>
        <Outputs>
${variables.map((variable, index) => (variable.causality === 'output' ? `            <Unknown index="${index + 1}"/>` : null)).filter(Boolean).join('\n')}
        </Outputs>
${derivativeVariables.length ? `        <Derivatives>
${derivativeVariables.map((variable, position) => `            <Unknown index="${indexOf.get(variable.valueReference)}"${dependencyAttribute(dependencies[position])}/>`).join('\n')}
        </Derivatives>
        <InitialUnknowns>
${derivativeVariables.map((variable) => `            <Unknown index="${indexOf.get(variable.valueReference)}"/>`).join('\n')}
        </InitialUnknowns>
` : ''}    </ModelStructure>
</fmiModelDescription>
`;
}

export function modelDescription3ModelExchangeXml({
    modelName, instantiationToken, modelIdentifier, stateVariables, parameterVariables, derivativeVariables, indicatorVariables, dependencies,
    providesDirectionalDerivatives, supportsStateCapture, timeValueReference, ownership = null, defaultExperiment = null, needsCompletedIntegratorStep = false
}) {
    const rollback = supportsStateCapture ? 'true' : 'false';
    const rights = Object.entries(fmiAttributes(ownership)).map(([name, value]) => ` ${name}="${escapeXml(value.replace(/[\r\n]+/g, ' '))}"`).join('');
    const variables = inValueReferenceOrder([...stateVariables, ...parameterVariables]);
    const units = [...new Set(['s', ...variables.map((variable) => variable.unit).filter(Boolean), ...derivativeVariables.map((variable) => variable.unit).filter(Boolean)])];
    const dependencyAttribute = (list) => (list ? ` dependencies="${list.join(' ')}"` : '');
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="3.0" modelName="${escapeXml(modelName)}" instantiationToken="${instantiationToken}"${rights} generationTool="Konjugate">
    <ModelExchange modelIdentifier="${escapeXml(modelIdentifier)}" needsCompletedIntegratorStep="${needsCompletedIntegratorStep ? 'true' : 'false'}" providesEvaluateDiscreteStates="false"
        canGetAndSetFMUState="${rollback}" canSerializeFMUState="${rollback}" providesDirectionalDerivatives="${providesDirectionalDerivatives ? 'true' : 'false'}" providesAdjointDerivatives="false"/>
    <UnitDefinitions>
${units.map((unit) => `        <Unit name="${escapeXml(unit)}"/>`).join('\n')}
    </UnitDefinitions>
${logCategoriesXml(true)}${defaultExperimentXml(defaultExperiment)}    <ModelVariables>
        <Float64 name="time" valueReference="${timeValueReference}" causality="independent" variability="continuous" unit="s" description="Simulation time"/>
${[
        float64VariablesXml(variables),
        ...derivativeVariables.map((variable) => `        <Float64 name="${escapeXml(variable.name)}" valueReference="${variable.valueReference}" causality="local" variability="continuous"${variable.unit ? ` unit="${escapeXml(variable.unit)}"` : ''} derivative="${variable.state.valueReference}"/>`),
        ...indicatorVariables.map((variable) => `        <Float64 name="${escapeXml(variable.name)}" valueReference="${variable.valueReference}" causality="local" variability="continuous"/>`)
    ].filter(Boolean).join('\n')}
    </ModelVariables>
    <ModelStructure>
${[
        ...variables.filter((variable) => variable.causality === 'output').map((variable) => `        <Output valueReference="${variable.valueReference}"/>`),
        ...derivativeVariables.map((variable, position) => `        <ContinuousStateDerivative valueReference="${variable.valueReference}"${dependencyAttribute(dependencies[position])}/>`),
        ...derivativeVariables.map((variable) => `        <InitialUnknown valueReference="${variable.valueReference}"/>`),
        ...indicatorVariables.map((variable) => `        <EventIndicator valueReference="${variable.valueReference}"/>`)
    ].join('\n')}
    </ModelStructure>
</fmiModelDescription>
`;
}

// What an FMI 3.0 export adds to the model's source: the constants engine/src/fmi3Glue.cpp reads.
function fmi3IdentitySource({ instantiationToken, timeValueReference, outputCount }) {
    return [
        '',
        '// FMI 3.0 identity, read by engine/src/fmi3Glue.cpp.',
        'namespace konjugate::sdk::v1 {',
        `extern const char* const fmi3InstantiationToken = "${instantiationToken}";`,
        `extern const unsigned int fmi3TimeValueReference = ${timeValueReference};`,
        `extern const unsigned int fmi3OutputCount = ${outputCount};`,
        '}',
        ''
    ].join('\n');
}

// The FMI 2.0 identity, appended to the source as FMI 3.0's is: fmi2Instantiate refuses another GUID (FMI review M1). The GUID is the
// hash of the source without it, as before, so the modelDescription.xml an export writes is unchanged.
function fmi2IdentitySource(guid) {
    return ['', '// FMI 2.0 identity, read by engine/src/fmiGlue.cpp.', 'namespace konjugate::sdk::v1 {', `extern const char* const fmi2Guid = "${guid}";`, '}', ''].join('\n');
}

// The model's C++ source, its modelIdentifier and its modelDescription.xml, as an export writes them: pure JS, no compiler, so a
// test can check an FMU made earlier against what the exporter writes now (tests/fmiExamples.test.mjs).
// fmiVersion is '2.0' (the default) or '3.0'; the model and its value references are the same for both.
// `fmuInterface` (src/fmuInterface.mjs) is the interface a project with ports declares; without it, every state is an output, as before.
// `includeSources`: the FMU carries its C++ sources (fmuSourceEntries), which an FMI 2.0 description lists; the model and its identity are
// the same either way.
// `modelExchange`: a Model Exchange FMU (src/fmiModelExchangeCodeGen.mjs) instead of a Co-Simulation one, whose description and sources
// are written by the Co-Simulation path exactly as before.
export function describeFmu(document, modelName, { fmiVersion = '2.0', stopTime = null, fmuInterface = null, includeSources = false, rounding = 'engine', modelExchange = false } = {}) {
    checkedFmiVersion(fmiVersion);
    if (modelExchange) return describeModelExchangeFmu(document, modelName, { fmiVersion, stopTime, fmuInterface, includeSources, rounding });
    const { source, stateVariables, parameterVariables, supportsStateCapture, globalTimeStep, outputCount } = generateFmiModel(document, { fmuInterface, rounding });
    // The output interval the model's active run configuration records at, else its global step; and the run's end when known.
    const runConfiguration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
    const stepSize = Number.isFinite(runConfiguration?.outputInterval) && runConfiguration.outputInterval > 0 ? runConfiguration.outputInterval : globalTimeStep;
    const defaultExperiment = { startTime: 0, stopTime: Number.isFinite(stopTime) && stopTime > 0 ? stopTime : undefined, stepSize };
    const modelIdentifier = (modelName || 'model').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=\d)/, '_');
    if (fmiVersion === '3.0') {
        const timeValueReference = stateVariables.length + parameterVariables.length;
        const identity = { timeValueReference, outputCount };
        const instantiationToken = `{${deterministicGuid(modelIdentifier, `${source}${fmi3IdentitySource({ ...identity, instantiationToken: '' })}`)}}`;
        const fmi3Source = `${source}${fmi3IdentitySource({ ...identity, instantiationToken })}`;
        const xml = modelDescription3Xml({
            modelName: modelName || 'model', instantiationToken, modelIdentifier, stateVariables, parameterVariables, supportsStateCapture,
            globalTimeStep, timeValueReference, ownership: document.ownership, defaultExperiment
        });
        return { source: fmi3Source, modelSource: source, modelIdentifier, xml, fmiVersion };
    }
    const guid = deterministicGuid(modelIdentifier, source);
    const xml = modelDescriptionXml({
        modelName: modelName || 'model', guid, modelIdentifier, stateVariables, parameterVariables, supportsStateCapture, ownership: document.ownership,
        defaultExperiment, globalTimeStep, sourceFiles: includeSources ? sourceFileNames('2.0') : null
    });
    // `modelSource`: the model before either version's identity, the same for FMI 2.0 and 3.0.
    return { source: `${source}${fmi2IdentitySource(guid)}`, modelSource: source, modelIdentifier, xml, fmiVersion };
}

function describeModelExchangeFmu(document, modelName, { fmiVersion, stopTime, fmuInterface, includeSources, rounding }) {
    const generated = generateFmiModelExchangeModel(document, { fmuInterface, rounding });
    const { source, stateVariables, parameterVariables, supportsStateCapture, globalTimeStep, outputCount } = generated;
    const runConfiguration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
    const stepSize = Number.isFinite(runConfiguration?.outputInterval) && runConfiguration.outputInterval > 0 ? runConfiguration.outputInterval : globalTimeStep;
    const defaultExperiment = { startTime: 0, stopTime: Number.isFinite(stopTime) && stopTime > 0 ? stopTime : undefined, stepSize };
    const modelIdentifier = (modelName || 'model').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(?=\d)/, '_');
    const common = {
        modelName: modelName || 'model', modelIdentifier, stateVariables, parameterVariables, derivativeVariables: generated.derivativeVariables,
        dependencies: generated.dependencies, providesDirectionalDerivatives: generated.providesDirectionalDerivatives, supportsStateCapture,
        ownership: document.ownership, defaultExperiment, globalTimeStep, needsCompletedIntegratorStep: generated.needsCompletedIntegratorStep
    };
    const details = { indicatorCount: generated.indicatorVariables.length, providesDirectionalDerivatives: generated.providesDirectionalDerivatives };
    if (fmiVersion === '3.0') {
        const timeValueReference = stateVariables.length + parameterVariables.length;
        const identity = { timeValueReference, outputCount };
        const instantiationToken = `{${deterministicGuid(modelIdentifier, `${source}${fmi3IdentitySource({ ...identity, instantiationToken: '' })}`)}}`;
        const xml = modelDescription3ModelExchangeXml({ ...common, instantiationToken, indicatorVariables: generated.indicatorVariables, timeValueReference });
        return { source: `${source}${fmi3IdentitySource({ ...identity, instantiationToken })}`, modelSource: source, modelIdentifier, xml, fmiVersion, modelExchange: true, ...details };
    }
    const guid = deterministicGuid(modelIdentifier, source);
    const xml = modelDescriptionModelExchangeXml({
        ...common, guid, indicatorCount: generated.indicatorVariables.length, sourceFiles: includeSources ? sourceFileNames('2.0', true) : null
    });
    return { source: `${source}${fmi2IdentitySource(guid)}`, modelSource: source, modelIdentifier, xml, fmiVersion, modelExchange: true, ...details };
}

// document must already be flattened (stripEdgeGroups(executionProjectDocument(...))), matching
// every other codeExport.mjs/fmiCodeGen.mjs entry point. engineOptions is the same
// {applicationPath, resourcesPath, packaged} shape resolveEnginePath()/cppProviderSdkPath() take
// elsewhere. fmiVersion is '2.0' (the default) or '3.0'. Returns a Buffer -- the finished .fmu file's bytes.
// The notices an FMU built by Konjugate's own compiler carries (docs/proposals/oneCompilerEveryPlatform.md, recommendation 20), in the
// folder FMI 3.0 gives licences (documentation/licenses/; a plain folder in FMI 2.0): Zig's compiler_rt (MIT, with parts from musl, MIT)
// is in every binary it builds, and a Windows binary also has mingw-w64's runtime, gdtoa's number formatting and winpthreads. libc++,
// libc++abi and libunwind need none (the LLVM Exceptions); glibc and macOS's libSystem are the host's own. `licencesDirectory` is
// Konjugate's thirdPartyLicenses/. The README is the same for every platform, so an Every platform FMU's merged licences never differ.
// Returns { path: bytes } for the archive.
export async function zigLicenceEntries(licencesDirectory, platform = process.platform) {
    const files = ['zig.txt', 'musl.txt', ...(platform === 'win32' ? ['mingwW64.txt'] : [])];
    const entries = {};
    for (const file of files) entries[`documentation/licenses/${file}`] = new Uint8Array(await readFile(join(licencesDirectory, file)));
    const readme = [
        'This FMU\'s binaries were built by Zig, the C and C++ compiler Konjugate carries. What of Zig\'s runtime they contain, and',
        'what carries a licence notice, is listed here:',
        '',
        '- zig.txt: Zig\'s compiler_rt (MIT).',
        '- musl.txt: the parts of compiler_rt taken from musl (MIT).',
        '- mingwW64.txt (with a Windows binary only): mingw-w64\'s C runtime, with the notices of gdtoa and winpthreads.',
        '',
        'libc++, libc++abi and libunwind are in them too, under the Apache License 2.0 with LLVM Exceptions, which asks no notice of a',
        'program built with them.',
        ''
    ].join('\n'); // i18n-ignore: a file inside the FMU, for whoever opens it, in English as the licences are
    entries['documentation/licenses/README.txt'] = new TextEncoder().encode(readme);
    return entries;
}

// ---- Its C++ sources (docs/proposals/oneCompilerEveryPlatform.md, Part C1, recommendation 14) ------------------------------------------
// What an FMU carries when "Include its C++ sources" is chosen, under sources/, the same for every platform: the generated model (its
// programs, the program SDK and the integrators pasted in), the FMI glue, written on the standard's own headers, which whoever builds it
// supplies as both standards have it, the one Konjugate header they include, a build description (FMI 3.0.2 §2.4.10, which FMI 2.0.4
// importers read too) and a README with the exact commands. No compiler options in the description (they are compiler-specific: MSVC
// refuses -ffp-contract=on) and no CMake: the README's one command is the build.
const sourceFileNames = (fmiVersion, modelExchange = false) => ['model.cpp', modelExchange
    ? (fmiVersion === '3.0' ? 'fmi3ModelExchangeGlue.cpp' : 'fmi2ModelExchangeGlue.cpp')
    : (fmiVersion === '3.0' ? 'fmi3Glue.cpp' : 'fmiGlue.cpp')];
// The Konjugate header the glue includes: the Co-Simulation contract, or Model Exchange's.
const contractHeader = (modelExchange) => (modelExchange ? 'modelExchangeModel.hpp' : 'simulationModel.hpp');

export function buildDescriptionXml(modelIdentifier, fmiVersion, modelExchange = false) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<fmiBuildDescription fmiVersion="3.0">
    <BuildConfiguration modelIdentifier="${escapeXml(modelIdentifier)}">
        <SourceFileSet language="C++20">
${sourceFileNames(fmiVersion, modelExchange).map((file) => `            <SourceFile name="${escapeXml(file)}"/>`).join('\n')}
            <IncludeDirectory name="."/>
        </SourceFileSet>
    </BuildConfiguration>
</fmiBuildDescription>
`;
}

// The README: how to build the binary that gives Konjugate's numbers, with each compiler, and whose each file is.
export function sourcesReadme({ modelIdentifier, fmiVersion, ownership = null, modelExchange = false }) {
    const major = fmiVersion === '3.0' ? 3 : 2;
    const glue = sourceFileNames(fmiVersion, modelExchange)[1];
    const headers = `<FMI ${major}.0 headers>`;
    // Multiply-adds contracted as Konjugate's engine for the platform is built (engine/src/cppToolchain.cpp, fpContractFlag): never on Linux
    // or Windows, within an expression on macOS.
    const flags = `-std=c++20 -O1 -ffp-contract=off -shared -fPIC -DFMI${major}_OVERRIDE_FUNCTION_PREFIX -I${headers} -I.`;
    const rights = fmiAttributes(ownership);
    const owner = [rights.copyright ?? rights.author, rights.license ? `licence: ${rights.license}` : ''].filter(Boolean).join(', ');
    return [
        `${modelIdentifier}: sources`,
        '',
        'These are the C++ sources of this FMU\'s binaries, written by Konjugate. Built as below, the library gives the numbers the',
        'binaries Konjugate built give. Another compiler, other flags or another processor may change the last bits of a number.',
        '',
        'Building',
        '',
        `The FMI ${major}.0 headers (fmi${major}Functions.h and the two it includes) are not here, as the standard has it: take them from`,
        `https://github.com/modelica/fmi-standard (the release matching FMI ${major}.0) and put their folder where ${headers} stands.`,
        `-DFMI${major}_OVERRIDE_FUNCTION_PREFIX keeps the functions' plain names, which an FMU's binary exports; leave it out and define`,
        `FMI${major}_FUNCTION_PREFIX=${modelIdentifier}_ instead to link this model into a program of your own. Put the library in the`,
        'folder of binaries/ that names its platform (FMI 3.0: x86_64-linux, aarch64-darwin, x86_64-windows ...; FMI 2.0: linux64,',
        'darwin64, win64), named as below.',
        '',
        'clang or gcc (Linux; on a Mac use clang++ with -ffp-contract=on in place of -ffp-contract=off, add -mmacosx-version-min=11.0',
        'and name the library .dylib):',
        `    c++ ${flags} model.cpp ${glue} -o ${modelIdentifier}.so`,
        '',
        'Microsoft Visual C++ (Windows, in a Developer Command Prompt):',
        `    cl /std:c++20 /O1 /EHsc /LD /DFMI${major}_OVERRIDE_FUNCTION_PREFIX /I${headers} /I. model.cpp ${glue} /Fe${modelIdentifier}.dll`,
        '',
        'Zig (for this computer, or for another with -target, for example x86_64-linux-gnu.2.28, aarch64-macos.11.0 or',
        'x86_64-windows-gnu; for a macOS target, -ffp-contract=on in place of -ffp-contract=off):',
        `    zig c++ ${flags} model.cpp ${glue} -o ${modelIdentifier}.so`,
        '',
        'Licence',
        '',
        `konjugate/${contractHeader(modelExchange)}, ${glue} and the code model.cpp holds from Konjugate (its integrators, the program SDK and the`,
        'runtime that keeps a program) are Konjugate\'s, under the Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/); each keeps',
        'its notice.',
        '',
        `The model itself in model.cpp (its equations, written as code, its parameters and its programs) is its author's${owner ? `: ${owner}` : ', under the terms its author gives'}.`,
        ''
    ].join('\n'); // i18n-ignore: a file inside the FMU, for whoever opens it, in English as the code is
}

// The sources/ entries of an FMU's archive: `source` the model as compiled (with its FMI identity), `glueSource` and
// `simulationModelHeader` read from the engine's SDK.
// A Model Exchange FMU (`modelExchange`) carries its own glue and konjugate/modelExchangeModel.hpp as `simulationModelHeader`.
export function fmuSourceEntries({ modelIdentifier, fmiVersion, source, glueSource, simulationModelHeader, ownership = null, modelExchange = false }) {
    const encode = (text) => new TextEncoder().encode(text);
    const [model, glue] = sourceFileNames(fmiVersion, modelExchange);
    return {
        'sources/buildDescription.xml': encode(buildDescriptionXml(modelIdentifier, fmiVersion, modelExchange)),
        [`sources/${model}`]: encode(source),
        [`sources/${glue}`]: encode(glueSource),
        [`sources/konjugate/${contractHeader(modelExchange)}`]: encode(simulationModelHeader),
        'sources/README.txt': encode(sourcesReadme({ modelIdentifier, fmiVersion, ownership, modelExchange }))
    };
}

// `compiler`: the C++ compiler to build with (Settings' or Konjugate's own, src/konjugateCompiler.mjs); none leaves it to the engine.
// `includeSources`: the FMU carries its C++ sources too (fmuSourceEntries), off unless asked for.
// `targets` (an Every platform export, everyPlatformPlan): build one binary per target and merge them into one FMU; `zig` is Konjugate's own
// compiler, which builds every target but this computer's when `compiler` (this computer's, chosen in Settings) is not Zig itself.
// `onProgress({ step, count, target })` before each build: a platform's first build with Zig also builds its runtime, a minute or two.
// `signal` stops it (an AbortError): between platforms, and the build running.
// `rounding`: for tests only, never an export setting: 'fused' rounds each expression's multiply-adds once (src/codeExport.mjs,
// withAsInterpretedDefinition) to check the build that the export keeps the engine's rounding.
// `modelExchange`: a Model Exchange FMU (describeFmu), built against the Model Exchange glue.
export async function generateFmuPackage(document, { modelName, engineOptions, fmiVersion = '2.0', stopTime = null, fmuInterface = null, compiler = null, includeSources = false,
    targets = null, zig = null, onProgress = () => {}, signal = null, rounding = 'engine', modelExchange = false }) {
    const executable = await resolveEnginePath(engineOptions);
    if (!executable) throw new LocalizedError('fmiExport.noEngine');

    const { source, modelIdentifier, xml } = describeFmu(document, modelName, { fmiVersion, stopTime, fmuInterface, includeSources, rounding, modelExchange });
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmuExport-'));
    try {
        const sourcePath = join(directory, 'model.cpp');
        await writeFile(sourcePath, source, 'utf8');
        const gluePath = join(cppProviderSdkPath(engineOptions), 'src', sourceFileNames(fmiVersion, modelExchange)[1]);
        const licencesDirectory = join(engineOptions.packaged ? engineOptions.resourcesPath : engineOptions.applicationPath, 'thirdPartyLicenses');
        const sources = includeSources ? fmuSourceEntries({
            modelIdentifier, fmiVersion, source, ownership: document.ownership, modelExchange,
            glueSource: await readFile(gluePath, 'utf8'),
            simulationModelHeader: await readFile(join(cppProviderSdkPath(engineOptions), 'include', 'konjugate', contractHeader(modelExchange)), 'utf8')
        }) : {};
        // One platform's FMU: its binary, built by `builder` (for `zigTarget` when given), with Zig's notices when Zig built it.
        const buildFor = async ({ platform, arch, builder, zigTarget }) => {
            const artifactPath = join(directory, `${platform}-${arch}`, `${modelIdentifier}${libraryExtension(platform)}`);
            await mkdir(dirname(artifactPath), { recursive: true });
            const execution = await runEngine(executable, [
                'buildSharedLibrary', sourcePath, gluePath,
                '--output', artifactPath,
                '--sdk-path', cppProviderSdkPath(engineOptions),
                ...(builder ? ['--compiler', builder] : []),
                ...(zigTarget ? ['--target', zigTarget] : [])
            ], {}, signal);
            if (execution.code !== 0) throw execution.diagnostics ? new Error(execution.diagnostics) : new LocalizedError('engine.process.exitedBuildingFmu', { code: String(execution.code) });
            const binary = new Uint8Array(await readFile(artifactPath));
            return zipSync({
                'modelDescription.xml': new TextEncoder().encode(xml),
                ...Object.fromEntries(platformDirectories(fmiVersion, { platform, arch }).map((folder) => [`binaries/${folder}/${modelIdentifier}${libraryExtension(platform)}`, binary])),
                ...(isZig(builder) ? await zigLicenceEntries(licencesDirectory, platform) : {}),
                ...sources
            }, { level: 6 });
        };
        if (!targets) return Buffer.from(await buildFor({ platform: process.platform, arch: process.arch, builder: compiler }));
        if (!zig) throw new LocalizedError('fmiExport.everyPlatformNeedsZig');
        const packages = [];
        for (const [index, target] of targets.entries()) {
            signal?.throwIfAborted();
            onProgress({ step: index + 1, count: targets.length, target });
            const here = target.platform === process.platform && target.arch === process.arch;
            // This computer's own build by its own compiler when that is the one chosen; every other platform by Zig, told its target.
            const builder = here && compiler && !isZig(compiler) ? compiler : zig;
            packages.push({ name: `${target.platform}-${target.arch}`, data: await buildFor({ ...target, builder, zigTarget: here ? null : target.zig }) });
        }
        return packages.length === 1 ? Buffer.from(packages[0].data) : mergeFmuPackages(packages);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

// An FMU's identity: FMI 2.0's guid, or FMI 3.0's instantiationToken (prefixed, so an FMI 2.0 and an
// FMI 3.0 file never match each other).
function guidOf(name, xmlBytes) {
    const text = new TextDecoder().decode(xmlBytes);
    const token = /\binstantiationToken="([^"]*)"/.exec(text);
    if (token) return `3.0 ${token[1]}`;
    const match = /guid="([^"]*)"/.exec(text);
    if (!match) throw new LocalizedError('fmiExport.noGuid', { name });
    return match[1];
}

// Joins one model's single-platform .fmu files into one: an Every platform export's builds (generateFmuPackage with `targets`, each
// platform built by Konjugate's own compiler), or exports of the identical model made on several computers ("Merge platform FMUs…") --
// pure zip surgery, no compiler involved. Files is [{name, data}], data a
// Buffer/Uint8Array of one .fmu's bytes; name is only used for error messages. Returns a Buffer.
export function mergeFmuPackages(files) {
    if (files.length < 2) throw new LocalizedError('fmiExport.tooFew');

    const archives = files.map(({ name, data }) => {
        let entries;
        try {
            entries = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
        } catch (error) {
            throw new LocalizedError('fmiExport.notZip', { name, reason: error.message });
        }
        if (!entries['modelDescription.xml']) throw new LocalizedError('fmiExport.noDescription', { name });
        return { name, entries, guid: guidOf(name, entries['modelDescription.xml']) };
    });

    const { guid: expectedGuid } = archives[0];
    for (const archive of archives) {
        if (archive.guid !== expectedGuid) {
            throw new LocalizedError('fmiExport.differentModel', { name: archive.name, first: archives[0].name });
        }
    }

    // Each binary by where it goes and the processor it is built for (FMI review #7): a Mac's (darwin32/64) slices are kept by processor and
    // made one universal binary; elsewhere a binary built for another processor than its FMI 2.0 folder means (linux64 and win64 mean
    // x86-64) goes under its platform tuple. The same place and processor with different bytes is not the same export.
    const merged = { 'modelDescription.xml': archives[0].entries['modelDescription.xml'] };
    const macSlices = new Map();
    const differing = (path, architecture) => (architecture ? new LocalizedError('fmiExport.sameFileDiffersFor', { path, architecture }) : new LocalizedError('fmiExport.sameFileDiffers', { path }));
    for (const archive of archives) {
        for (const [path, bytes] of Object.entries(archive.entries)) {
            // Its sources, the same for every platform (fmuSourceEntries): kept once, and two that differ are not the same export.
            if (path.startsWith('sources/') && !path.endsWith('/')) {
                if (merged[path] && !areBytesEqual(merged[path], bytes)) throw differing(path);
                merged[path] = bytes;
                continue;
            }
            // Its documentation, licences included (documentation/licenses/): kept as a union, the first copy of a path winning and a file
            // the first lacks (mingw-w64's notices, from a Windows binary's export) taken from the one that has it. Konjugate's exports of
            // one model write the same file wherever both have it (zigLicenceEntries' README is the same for every platform).
            if (path.startsWith('documentation/') && !path.endsWith('/')) {
                merged[path] ??= bytes;
                continue;
            }
            if (!path.startsWith('binaries/')) continue;
            const [, directory, file] = /^binaries\/([^/]+)\/(.+)$/.exec(path) ?? [];
            if (/^darwin(32|64)$/.test(directory ?? '') && machOSlices(bytes)) {
                if (!macSlices.has(path)) macSlices.set(path, { slices: new Map(), first: bytes });
                const kept = macSlices.get(path);
                for (const slice of machOSlices(bytes)) {
                    const earlier = kept.slices.get(slice.architecture);
                    if (earlier && !areBytesEqual(earlier.bytes, slice.bytes)) throw differing(path, slice.architecture);
                    kept.slices.set(slice.architecture, slice);
                }
                continue;
            }
            const architectures = binaryArchitectures(bytes);
            let target = path;
            if (architectures?.length === 1 && /^(linux|win)64$/.test(directory ?? '') && architectures[0] !== 'x86_64') {
                target = `binaries/${architectures[0]}-${directory.startsWith('win') ? 'windows' : 'linux'}/${file}`;
            }
            if (merged[target] && !areBytesEqual(merged[target], bytes)) throw differing(target, architectures?.[0]);
            merged[target] = bytes;
        }
    }
    for (const [path, { slices, first }] of macSlices) {
        merged[path] = slices.size === 1 || (machOSlices(first).length === slices.size) ? first : universalMachO([...slices.values()]);
    }
    return Buffer.from(zipSync(merged, { level: 6 }));
}

// The slices of a Mach-O binary, thin or universal: [{ architecture, cpuType, cpuSubtype, bytes }], or null when it is not one.
const machOArchitectures = new Map([[0x01000007, 'x86_64'], [0x0100000c, 'aarch64'], [7, 'x86'], [12, 'arm']]);
function machOSlices(bytes) {
    if (bytes.length < 12) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const magic = view.getUint32(0, false);
    if (magic === 0xcffaedfe || magic === 0xcefaedfe) {
        const cpuType = view.getUint32(4, true);
        return [{ architecture: machOArchitectures.get(cpuType) ?? `cpu ${cpuType}`, cpuType, cpuSubtype: view.getUint32(8, true), bytes }];
    }
    if (magic !== 0xcafebabe) return null;
    const count = view.getUint32(4, false);
    if (count === 0 || count > 32 || 8 + count * 20 > bytes.length) return null;
    const slices = [];
    for (let index = 0; index < count; index += 1) {
        const entry = 8 + index * 20;
        const cpuType = view.getUint32(entry, false);
        const offset = view.getUint32(entry + 8, false);
        const size = view.getUint32(entry + 12, false);
        if (offset + size > bytes.length) return null;
        slices.push({ architecture: machOArchitectures.get(cpuType) ?? `cpu ${cpuType}`, cpuType, cpuSubtype: view.getUint32(entry + 4, false), bytes: bytes.subarray(offset, offset + size) });
    }
    return slices;
}

// A universal (fat) Mach-O of `slices`, as Apple's lipo writes one: its header (big-endian), then each slice at an offset aligned to its
// processor's page (2^14 for ARM, 2^12 for Intel), in ascending CPU type.
function universalMachO(slices) {
    const ordered = [...slices].sort((left, right) => left.cpuType - right.cpuType);
    const alignOf = (slice) => ((slice.cpuType & 0xff) === 12 ? 14 : 12);
    let offset = 8 + ordered.length * 20;
    const placed = ordered.map((slice) => {
        const alignment = 2 ** alignOf(slice);
        offset = Math.ceil(offset / alignment) * alignment;
        const at = offset;
        offset += slice.bytes.length;
        return { ...slice, offset: at };
    });
    const bytes = new Uint8Array(offset);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0xcafebabe, false);
    view.setUint32(4, placed.length, false);
    placed.forEach((slice, index) => {
        const entry = 8 + index * 20;
        view.setUint32(entry, slice.cpuType, false);
        view.setUint32(entry + 4, slice.cpuSubtype, false);
        view.setUint32(entry + 8, slice.offset, false);
        view.setUint32(entry + 12, slice.bytes.length, false);
        view.setUint32(entry + 16, alignOf(slice), false);
        bytes.set(slice.bytes, slice.offset);
    });
    return bytes;
}

function areBytesEqual(a, b) {
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) if (a[index] !== b[index]) return false;
    return true;
}
