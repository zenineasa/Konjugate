/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The app's FMU resolver as it was (src/fmiResolver.mjs) before the engine resolved FMUs itself (engine/src/fmuResolution.cpp;
// docs/proposals/engineCommandLine.md, stage 5): kept here, unchanged but for its imports, as the reference tests/engine/fmuResolution.mjs
// holds the engine's resolver to, byte for byte.

// Resolves a node's `kind: "fmi"` implementation (see docs/projectSchema.md) into an ordinary
// `kind: "cpp"` computational-node-provider implementation, exactly like src/pluginResolver.mjs
// turns `kind: "plugin"` into `kind: "cpp"`/`"python"` before the engine ever sees the document --
// the engine itself has zero FMI-specific knowledge. The generated C++ source is the FMU's variable
// table handed to konjugate/fmiImportedNode.hpp's driver, a konjugate::sdk::v1::NodeProvider that
// dlopen()s the FMU's binary for this machine (src/fmiBinary.mjs chooses it) at runtime and runs
// it in Co-Simulation through the real FMI 2.0 or 3.0 C API (konjugate/fmiDynamicLoad.hpp), then runs
// through the exact same in-process computational-node-provider path added for this feature
// (engine/src/providerInProcessNodeShim.cpp) -- see docs/interactionProviders.md.
//
// Output-value semantics: an FMU's causality="output" variable is an algebraic VALUE (e.g. a
// reported temperature), not a rate -- so every generated output is marked `setsValue: true`
// (see docs/projectSchema.md), the engine's real DAE-style algebraic-state mechanism, rather than
// folded into its target state as a derivative and Euler-integrated. The engine writes the FMU's
// reported value directly into the target state every substep, with zero approximation error and
// no dependency on any particular solver's arithmetic -- see NodeProviderOutputBinding::setsValue
// in engine/include/executionPlan.hpp. An earlier version of this resolver used a synthetic
// feedback input port and contributed `(fmuValue - stateAtStartOfSubstep) / stepSize` instead --
// exact only because Explicit Euler's specific single-stage arithmetic happens to cancel that back
// to `fmuValue`, the same Euler-specific trick `setsValue` itself replaced elsewhere (see
// docs/interactionProviders.md's `addGradient` section and docs/proposals/causalInferenceInputReplay.md)
// -- before being replaced with this one.

import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { chosenFmuInterface, fmuInterfaces, interfaceModelIdentifier, parseModelDescription } from '../../../src/fmiModelDescription.mjs';
import { chooseInstalledFmuBinary, describeChosenBinary } from '../../../src/fmiBinary.mjs';
import { fittedInUse } from '../../../src/fittedParts.mjs';
import { bindingTransformsRequirement, fmuAttachmentsRequirement, fmuStartValuesRequirement } from '../../../src/nodeProgram.mjs';
import { installedFmuArchive } from '../../../src/fmuPackage.mjs';
import { currentBuildFor, installedBuildInformation } from '../../../src/fmuBuilds.mjs';
import { LocalizedError, t } from '../../../src/i18n.mjs';

// Said in the person's language wherever it is shown (src/i18n.mjs LocalizedError), with a code naming the kind of problem.
export class FmiResolutionError extends LocalizedError {
    constructor(key, values = {}, code = 'FMI_RESOLUTION_FAILED') {
        super(key, values);
        this.name = 'FmiResolutionError';
        this.code = code;
    }
}

const versionPattern = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;

// Konjugate's own binding/output keys must be lower camel case (engine/src/modelValidator.cpp's
// symbolPattern, `^[a-z][A-Za-z0-9]*$`) -- but a real vendor FMU's variable names are under no
// such constraint (dots for hierarchical structure, e.g. "Decay.Level", leading digits,
// underscores, ...). Rather than exposing raw FMU names as binding keys (which would simply fail
// validation for most real FMUs), this resolver deterministically sanitizes each FMU variable
// name into a valid key and uses THAT consistently everywhere a key is needed -- the project's own
// `bindings[]`/`outputs[]` JSON is written against these sanitized keys, not the FMU's raw names
// (a human hand-editing JSON derives one from the other with this same rule).
function sanitizeToLowerCamelCase(name) {
    const parts = String(name).split(/[^A-Za-z0-9]+/).filter(Boolean);
    let result = parts.length
        ? parts[0].charAt(0).toLowerCase() + parts[0].slice(1)
            + parts.slice(1).map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('')
        : '';
    if (!/^[a-z]/.test(result)) result = `v${result}`;
    result = result.replace(/[^A-Za-z0-9]/g, '');
    return result || 'v';
}

// Detects a sanitized-key collision between two differently-named FMU variables (e.g.
// "Motor.Speed" and "motorSpeed" would both sanitize to "motorSpeed") -- rare in practice, but a
// silent collision would mean one binding/output secretly aliases two different FMU variables, so
// this is checked explicitly and rejected with a clear error rather than risked.
function keyByVariableName(variables, which) {
    const keys = new Map();
    for (const variable of variables) {
        const key = sanitizeToLowerCamelCase(variable.name);
        const collidingName = [...keys.entries()].find(([, existingKey]) => existingKey === key)?.[0];
        if (collidingName) {
            throw new FmiResolutionError(which === 'output' ? 'fmiResolver.keyCollisionOutput' : 'fmiResolver.keyCollisionInput',
                { name: variable.name, other: collidingName, key }, 'FMU_KEY_COLLISION');
        }
        keys.set(variable.name, key);
    }
    return keys;
}

// A valid, safe C++ string literal for any JS string: JSON's escaping (\\, \", \n, ...) is valid C++, except \u00XX for
// control characters below 0xA0 (illegal as universal character names in C++), which are emitted as 3-digit octal escapes.
export function cppStringLiteral(text) {
    return JSON.stringify(String(text)).replace(/\\u00([0-9a-fA-F]{2})|[\x7f-\x9f]/g, (match, hex) => {
        const code = hex ? Number.parseInt(hex, 16) : match.charCodeAt(0);
        return code < 0xa0 ? `\\${code.toString(8).padStart(3, '0')}` : match;
    });
}

// Each FMI type as the driver's konjugate::fmi::ValueType (engine/include/konjugate/fmiImportedNode.hpp).
const cppValueTypes = {
    Real: 'float64', Integer: 'int32', Boolean: 'boolean', Enumeration: 'enumeration',
    Float64: 'float64', Float32: 'float32', Int8: 'int8', UInt8: 'uint8', Int16: 'int16', UInt16: 'uint16',
    Int32: 'int32', UInt32: 'uint32', Int64: 'int64', UInt64: 'uint64'
};

// How the driver treats a variable: an input is set before every step; a fixed parameter only in initialization mode;
// a tunable one there and whenever its value changes between steps. A parameter that does not say it is tunable is
// fixed, as the standard has it.
function variableRole(variable) {
    if (variable.causality === 'output') return 'output';
    if (variable.causality === 'input') return 'input';
    return variable.variability === 'tunable' ? 'tunableParameter' : 'fixedParameter';
}

// A path inside the packages folder as the generated source names it: relative to that folder, with forward slashes, so the source
// (which the engine's build cache is keyed by) is the same in every profile. The driver makes it absolute again from
// KONJUGATE_FMU_DIRECTORY, which the engine sets from the run's providers.fmuDirectory (konjugate/fmiImportedNode.hpp, locate).
function packagesRelative(fmuDirectory, path) {
    const inside = relative(resolve(fmuDirectory), path);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new FmiResolutionError('fmiResolver.unsafePath', {}, 'FMU_REFERENCE_INVALID');
    return inside.split(sep).join('/');
}

// The FMU's resources directory, relative to the packages folder, as the driver makes it into what its FMI version asks for at
// instantiation: FMI 2.0 a file: URI, FMI 3.0 an absolute path ending in a separator (the Reference FMUs refuse one without), or
// none (empty) when an FMI 3.0 FMU has no resources directory. FMI 2.0's URI is given either way, as FMPy gives it.
async function resourceLocation(fmuDirectory, fmuRoot, fmiVersion) {
    const directory = resolve(fmuRoot, 'resources');
    if (!fmiVersion.startsWith('3.')) return packagesRelative(fmuDirectory, directory);
    const exists = await stat(directory).then((entry) => entry.isDirectory(), () => false);
    return exists ? packagesRelative(fmuDirectory, directory) : '';
}

// A finite JS number as a C++ double literal that reads back exactly.
function cppDouble(value) {
    const normalized = Object.is(value, -0) ? 0 : value;
    const text = String(normalized);
    return /[.eE]/.test(text) ? text : `${text}.0`;
}

// Validates a binding's optional `transform` (docs/proposals/ssp.md, stage 2): `{ factor?, offset?, from? }` or
// `{ map: [[from, to], …], from? }`. Returns a normalized `{ kind: 'linear', factor, offset }` or `{ kind: 'map', map }`,
// or null when the binding has no transform; throws FmiResolutionError when malformed.
function validateBindingTransform(transform, variable, modelName) {
    if (transform === undefined || transform === null) return null;
    const fail = (detail) => {
        throw new FmiResolutionError('fmiResolver.transformInvalid', { name: modelName, variable: variable.name, detail }, 'FMU_TRANSFORM_INVALID');
    };
    if (typeof transform !== 'object' || Array.isArray(transform)) fail('not an object');
    if (transform.map !== undefined) {
        if (!Array.isArray(transform.map) || !transform.map.length) fail('map must be a non-empty array');
        const map = transform.map.map((entry) => {
            if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'number' || !Number.isFinite(entry[0]) || typeof entry[1] !== 'number' || !Number.isFinite(entry[1])) {
                fail('map entries must be pairs of finite numbers');
            }
            return [entry[0], entry[1]];
        });
        return { kind: 'map', map };
    }
    const hasFactor = transform.factor !== undefined;
    const hasOffset = transform.offset !== undefined;
    if (!hasFactor && !hasOffset) fail('expected factor/offset or map');
    const factor = hasFactor ? transform.factor : 1;
    const offset = hasOffset ? transform.offset : 0;
    if (typeof factor !== 'number' || !Number.isFinite(factor)) fail('factor must be a finite number');
    if (typeof offset !== 'number' || !Number.isFinite(offset)) fail('offset must be a finite number');
    if (factor === 1 && offset === 0) return null;
    return { kind: 'linear', factor, offset };
}

// Wraps `innerExpr` in a tiny NodeProvider that transforms bound input values before the FMU sees them (both on initialOutputs
// and evaluate), so konjugate/fmiImportedNode.hpp itself stays unchanged. Emitted only when at least one binding has a transform.
function generateTransformWrapper(innerExpr, boundInputs, boundTransforms, modelName, withEvents = false) {
    const cases = [];
    for (let port = 0; port < boundInputs.length; port += 1) {
        const transform = boundTransforms[port];
        if (!transform) continue;
        const variable = boundInputs[port];
        if (transform.kind === 'linear') {
            const expr = transform.factor === 1
                ? `raw + (${cppDouble(transform.offset)})`
                : transform.offset === 0
                    ? `(${cppDouble(transform.factor)}) * raw`
                    : `(${cppDouble(transform.factor)}) * raw + (${cppDouble(transform.offset)})`;
            cases.push(`            { const double raw = values_[${port}]; values_[${port}] = ${expr}; }`);
        } else {
            const branches = transform.map.map(([from, to], index) =>
                `                ${index === 0 ? 'if' : 'else if'} (rounded == ${cppDouble(from)}) values_[${port}] = ${cppDouble(to)};`
            ).join('\n');
            const message = cppStringLiteral('No mapping entry for value '); // i18n-ignore: generated C++ runtime error message inside the provider
            const tail = cppStringLiteral(` on input '${variable.name}' of FMU '${modelName}'.`); // i18n-ignore: generated C++ runtime error message inside the provider
            cases.push(`            {\n                const double raw = values_[${port}];\n                const double rounded = std::floor(raw + 0.5);\n${branches}\n                else throw std::runtime_error(${message} + konjugate::fmi::numberText(raw) + ${tail});\n            }`);
        }
    }
    // An FMU imported for Model Exchange is a node with events (konjugate::sdk::v1::NodeWithEvents): the wrapper is one too, and passes its
    // accepted steps on with the same inputs transformed.
    const bases = withEvents ? 'public konjugate::sdk::v1::NodeProvider, public konjugate::sdk::v1::NodeWithEvents' : 'public konjugate::sdk::v1::NodeProvider';
    // Every call of a node with events is passed on (its events since stage 2, its derivatives and nominals since stage 4), the inputs
    // transformed; the derivatives by a linearly transformed input are the FMU's by its own input times the factor (a mapped input is
    // discrete, with no derivative).
    const columnScales = boundInputs.map((_, port) => {
        const transform = boundTransforms[port];
        if (!transform) return null;
        return transform.kind === 'linear' ? cppDouble(transform.factor) : '0.0';
    });
    const scaleLines = columnScales.map((scale, port) => (scale === null ? null : `                for (std::size_t row = 0; row < rows; ++row) entries[row * columns + ${port}] *= ${scale};`)).filter(Boolean);
    const forwardEvents = withEvents ? `
        konjugate::sdk::v1::AcceptedStepOutcome acceptedStep(const konjugate::sdk::v1::EvaluationContext& context) override {
            return events().acceptedStep(transformed(context));
        }
        std::size_t eventIndicatorCount() const override { return events().eventIndicatorCount(); }
        void eventIndicators(const konjugate::sdk::v1::EvaluationContext& context, double* values) override {
            events().eventIndicators(transformed(context), values);
        }
        konjugate::sdk::v1::EventUpdateOutcome eventUpdate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::EventUpdateKind kind,
                                                           konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return events().eventUpdate(transformed(context), kind, outputs);
        }
        bool nextEventTime(double& time) const override { return events().nextEventTime(time); }
        bool stepEventPending() const override { return events().stepEventPending(); }
        konjugate::sdk::v1::EventUpdateOutcome substepEnd(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return events().substepEnd(transformed(context), outputs);
        }
        bool providesJacobian() const override { return events().providesJacobian(); }
        void jacobian(const konjugate::sdk::v1::EvaluationContext& context, double* entries) override {
            events().jacobian(transformed(context), entries);
            const auto description = inner_->describe();
            const std::size_t rows = description.outputs.size();
            const std::size_t columns = description.inputs.size();
            static_cast<void>(rows);
            static_cast<void>(columns);
${scaleLines.join('\n')}
        }
        bool stateNominals(double* values) override { return events().stateNominals(values); }
        konjugate::sdk::v1::NodeWithEvents& events() const { return dynamic_cast<konjugate::sdk::v1::NodeWithEvents&>(*inner_); }` : '';
    return `    class TransformedFmuProvider final : ${bases} {
    public:
        explicit TransformedFmuProvider(std::unique_ptr<konjugate::sdk::v1::NodeProvider> inner) : inner_(std::move(inner)) {
            const auto description = inner_->describe();
            keys_.reserve(description.inputs.size());
            for (const auto& input : description.inputs) keys_.push_back(input.key);
            keyViews_.reserve(keys_.size());
            for (const auto& key : keys_) keyViews_.emplace_back(key);
        }
        konjugate::sdk::v1::NodeProviderDescription describe() const override { return inner_->describe(); }
        void initialize(const konjugate::sdk::v1::InitializationContext& context) override { inner_->initialize(context); }
        void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            inner_->evaluate(transformed(context), outputs);
        }
        bool initialOutputs(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return inner_->initialOutputs(transformed(context), outputs);
        }
        std::vector<std::byte> checkpoint() const override { return inner_->checkpoint(); }
        void restore(std::span<const std::byte> payload) override { inner_->restore(payload); }
        void shutdown() noexcept override { inner_->shutdown(); }${forwardEvents}
    private:
        konjugate::sdk::v1::EvaluationContext transformed(const konjugate::sdk::v1::EvaluationContext& context) const {
            values_.resize(context.inputs.size());
            for (std::size_t index = 0; index < context.inputs.size(); ++index) values_[index] = context.inputs.at(index);
${cases.join('\n')}
            return {context.simulationTime, context.stepSize, konjugate::sdk::v1::InputView(values_, keyViews_)};
        }
        std::unique_ptr<konjugate::sdk::v1::NodeProvider> inner_;
        std::vector<std::string> keys_;
        std::vector<std::string_view> keyViews_;
        mutable std::vector<double> values_;
    };
    return std::make_unique<TransformedFmuProvider>(${innerExpr});`;
}

// The generated source: the FMU's variable table handed to the shared driver, makeImportedFmu2 or makeImportedFmu3
// (engine/include/konjugate/fmiImportedNode.hpp), which runs it as the FMI standard orders.
// boundInputs: the inputs and parameters the node binds to a state or a shared parameter, which the driver sets from the
// node's inputs; givenVariables: those given a value in the file, rows marked given, set once when the run starts from an input
// port the engine fills with the value (a value binding), so the value is not in the source and changing it builds nothing
// again. Every other input and parameter is left out, so the FMU keeps its own start value for it.
// Whether an FMU can keep its state in a checkpoint: it can get, set and serialize it. One that cannot declines checkpoints (ImportedFmuSpec's
// savesState, written only then, so every other FMU's program is as it was) instead of failing at the first (docs/proposals/solverPlugins.md,
// recommendation 4).
const savesState = (description) => description.canGetAndSetFMUState === true && description.coSimulation?.canSerializeFMUState === true;
// The same for Model Exchange, from its own element.
const savesModelExchangeState = (description) => description.modelExchange?.canGetAndSetFMUState === true && description.modelExchange?.canSerializeFMUState === true;

// The keys a continuous state of an FMU imported for Model Exchange goes by: in the file its sanitized name (`states[].key`), and in the
// program the input reading its Rate state ("state" before it) and the output giving that state's rate ("rate" before it), so neither
// meets an input or output of the FMU's own.
const capitalized = (key) => key.charAt(0).toUpperCase() + key.slice(1);
export const modelExchangeStateInputKey = (key) => `state${capitalized(key)}`;
export const modelExchangeRateKey = (key) => `rate${capitalized(key)}`;

// An FMU's continuous states as the node names them: { name, key, ... } each, its key its sanitized name, refused when two meet.
export function continuousStateKeys(description) {
    const states = description.modelExchange?.continuousStates ?? [];
    const keys = keyByVariableName(states, 'input');
    return states.map((state) => ({ ...state, key: keys.get(state.name) }));
}

// A discrete input or parameter (an integer, Boolean or enumeration, or a real that does not change continuously) of an FMU imported for
// Model Exchange may change only at an event.
const discreteVariable = (variable) => !['Real', 'Float64', 'Float32'].includes(variable.type) || (variable.variability !== 'continuous' && variable.causality === 'input');

// The generated source of an FMU imported for Model Exchange (docs/proposals/modelExchange.md): its variable table, its continuous states
// and which variables are discrete, handed to makeImportedModelExchange2 or 3 (engine/include/konjugate/fmiModelExchangeNode.hpp).
function generateModelExchangeGlue({ description, binaryPath, binaryRelativePath, resources, guid, version, contentHash, inputKeys, outputKeys, boundInputs, boundTransforms = [], givenVariables, stageOutputs, states, stageDependencies = [] }) {
    const fmi3 = description.fmiVersion.startsWith('3.');
    const variable = (entry, key, given = false) => `{${cppStringLiteral(key)}, ${cppStringLiteral(entry.name)}, ${entry.valueReference}u, ValueType::${cppValueTypes[entry.type] ?? 'float64'}, Role::${variableRole(entry)}${given ? ', true' : ''}}`;
    const table = [
        ...boundInputs.map((entry) => ({ entry, key: inputKeys.get(entry.name) })),
        ...givenVariables.map((entry) => ({ entry, key: inputKeys.get(entry.name), given: true })),
        ...stageOutputs.map((entry) => ({ entry, key: outputKeys.get(entry.name) }))
    ];
    const rows = table.map(({ entry, key, given }) => `        ${variable(entry, key, given)}`);
    const stateRows = states.map((state) => `        {${cppStringLiteral(modelExchangeStateInputKey(state.key))}, ${cppStringLiteral(modelExchangeRateKey(state.key))}, ${cppStringLiteral(state.name)}, ${state.valueReference}u, ${state.derivativeValueReference}u}`);
    const discrete = table.map(({ entry }) => (entry.causality !== 'output' && discreteVariable(entry) ? '1' : '0'));
    // Stage 4: directional derivatives, and each unknown's dependencies as positions among the program's inputs (the table's inputs and
    // parameters, then the states), so only the entries the model structure has are asked for. Written only for an FMU that gives them, so
    // every other FMU's program is as it was.
    const knownNames = [...table.filter(({ entry }) => entry.causality !== 'output').map(({ entry }) => entry.name), ...states.map((state) => state.name)];
    const positionsOf = (declared) => declared.map((name) => knownNames.indexOf(name)).filter((position) => position >= 0);
    const unknownDependencies = [...states.map((state) => (Array.isArray(state.dependencies) ? state.dependencies : null)), ...stageDependencies];
    const directional = description.modelExchange.providesDirectionalDerivatives === true;
    const derivativeFields = directional
        ? `, ${description.modelExchange.numberOfEventIndicators}u, true,
        {${unknownDependencies.map((declared) => `{${declared === null ? '' : positionsOf(declared).map((position) => `${position}u`).join(', ')}}`).join(', ')}},
        {${unknownDependencies.map((declared) => (declared === null ? '1' : '0')).join(', ')}}`
        : (description.modelExchange.numberOfEventIndicators > 0 ? `, ${description.modelExchange.numberOfEventIndicators}u` : '');
    const inner = `konjugate::fmi::${fmi3 ? 'makeImportedModelExchange3' : 'makeImportedModelExchange2'}({
        ${cppStringLiteral(`fmi.${guid}.modelExchange`)}, ${cppStringLiteral(description.modelName)}, ${cppStringLiteral(guid)},
        ${cppStringLiteral(binaryPath)},
        ${cppStringLiteral(resources)},
        {
${rows.join(',\n')}
        },
        {
${stateRows.join(',\n')}
        },
        {${discrete.join(', ')}},
        ${savesModelExchangeState(description) ? 'true' : 'false'}, ${description.modelExchange.needsCompletedIntegratorStep ? 'true' : 'false'}${derivativeFields}
    })`;
    const hasTransform = boundTransforms.some(Boolean);
    const body = hasTransform ? generateTransformWrapper(inner, boundInputs, boundTransforms, description.modelName, true) : `    return ${inner};`;
    return `// Generated by src/fmiResolver.mjs for the imported FMU ${cppStringLiteral(description.modelName)}
// (guid ${cppStringLiteral(guid)}, version ${cppStringLiteral(version)}, FMI ${description.fmiVersion}, Model Exchange),
// running ${cppStringLiteral(binaryRelativePath)}.
// Content hash ${cppStringLiteral(contentHash)} -- embedded so replacing the installed FMU's binary in place builds this again.
// A node with events (konjugate::sdk::v1::NodeWithEvents): each continuous state's derivative is the whole rate of its Rate state,
// and each output that is not a state is worked out at every stage (stageValue in the resolved implementation's outputs[]).
#include <konjugate/fmiModelExchangeNode.hpp>${hasTransform ? '\n#include <cmath>' : ''}

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() {
    using konjugate::fmi::Role;
    using konjugate::fmi::ValueType;
${body}
}
`;
}

function generateGlue({ description, binaryPath, binaryRelativePath, resources, guid, version, contentHash, inputKeys, outputKeys, boundInputs, boundTransforms = [], givenVariables }) {
    const outputVariables = description.variables.filter((variable) => variable.causality === 'output');
    const fmi3 = description.fmiVersion.startsWith('3.');
    const variable = (entry, key, given = false) => `{${cppStringLiteral(key)}, ${cppStringLiteral(entry.name)}, ${entry.valueReference}u, ValueType::${cppValueTypes[entry.type] ?? 'float64'}, Role::${variableRole(entry)}${given ? ', true' : ''}}`;
    const row = (entry, key, given) => `        ${variable(entry, key, given)}`;
    // The given ones after the bound ones, so the FMU is set in the order it was before they came as ports.
    const rows = [
        ...boundInputs.map((entry) => row(entry, inputKeys.get(entry.name))),
        ...givenVariables.map((entry) => row(entry, inputKeys.get(entry.name), true)),
        ...outputVariables.map((entry) => row(entry, outputKeys.get(entry.name)))
    ];
    const inner = `konjugate::fmi::${fmi3 ? 'makeImportedFmu3' : 'makeImportedFmu2'}({
        ${cppStringLiteral(`fmi.${guid}`)}, ${cppStringLiteral(description.modelName)}, ${cppStringLiteral(guid)},
        ${cppStringLiteral(binaryPath)},
        ${cppStringLiteral(resources)},
        {
${rows.join(',\n')}
        }${savesState(description) ? '' : ',\n        false'}
    })`;
    const hasTransform = boundTransforms.some(Boolean);
    // A transform reads the bound inputs by port: the given ones, after them, pass through untouched.
    const body = hasTransform ? generateTransformWrapper(inner, boundInputs, boundTransforms, description.modelName) : `    return ${inner};`;
    return `// Generated by src/fmiResolver.mjs for the imported FMU ${cppStringLiteral(description.modelName)}
// (guid ${cppStringLiteral(guid)}, version ${cppStringLiteral(version)}, FMI ${description.fmiVersion}, Co-Simulation),
// running ${cppStringLiteral(binaryRelativePath)}.
// Content hash ${cppStringLiteral(contentHash)} -- embedded only so replacing the installed FMU's
// binary in place invalidates Konjugate's build cache instead of silently reusing a stale
// compiled artifact (see buildCppProvider's caching in engine/src/providerRuntime.cpp).
// Every declared output is marked setsValue in the resolved implementation's outputs[] (see
// resolveFmiSource below), so the value the driver reports is read by the engine as the state's
// algebraic value, not a derivative -- see this file's header comment.
#include <konjugate/fmiImportedNode.hpp>${hasTransform ? '\n#include <cmath>' : ''}

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() {
    using konjugate::fmi::Role;
    using konjugate::fmi::ValueType;
${body}
}
`;
}

// implementation is the node's raw `{kind:"fmi", fmuId, fmuVersion, bindings, outputs}` object.
// fmuDirectory is the packages root (parallel to pluginResolver.mjs's pluginDirectory) -- installed
// FMUs live under `${fmuDirectory}/fmus/<fmuId>/<fmuVersion>/`. Returns a resolved
// `{...implementation, kind:"cpp", providerApiVersion:1, source, bindings}` object; `outputs` is
// returned unchanged, since FMI import requires it to already name every FMU output exactly.
// An FMU is not switched off on its own (its node is): a list of disabled FMUs an older caller passes is not read.
export async function resolveFmiSource(implementation, fmuDirectory) {
    if (!fmuDirectory) throw new FmiResolutionError('fmiResolver.directoryMissing', {}, 'FMU_DIRECTORY_MISSING');
    const guid = implementation.fmuId;
    const version = implementation.fmuVersion;
    if (typeof guid !== 'string' || !guid || typeof version !== 'string' || !versionPattern.test(version)) {
        throw new FmiResolutionError('fmiResolver.referenceMissing', {}, 'FMU_REFERENCE_INVALID');
    }

    const fmusRoot = resolve(fmuDirectory, 'fmus');
    const fmuRoot = resolve(fmusRoot, guid, version);
    if (!fmuRoot.startsWith(`${fmusRoot}${sep}`)) throw new FmiResolutionError('fmiResolver.unsafePath', {}, 'FMU_REFERENCE_INVALID');

    let xmlText;
    try {
        xmlText = await readFile(resolve(fmuRoot, 'modelDescription.xml'), 'utf8');
    } catch {
        throw new FmiResolutionError('fmiResolver.notInstalled', { guid, version }, 'FMU_NOT_INSTALLED');
    }
    const description = parseModelDescription(xmlText);
    // Co-Simulation unless the node asks for Model Exchange or the FMU offers only that (docs/proposals/modelExchange.md).
    if (implementation.interface === 'modelExchange' && !description.modelExchange) {
        throw new FmiResolutionError('fmiResolver.noModelExchange', { name: description.modelName }, 'FMU_NO_MODEL_EXCHANGE');
    }
    const fmuInterface = chosenFmuInterface(description, implementation.interface);
    const modelExchange = fmuInterface === 'modelExchange';
    if ((modelExchange ? description.modelExchange : description.coSimulation)?.needsExecutionTool) {
        throw new FmiResolutionError('fmiResolver.needsTool', { name: description.modelName }, 'FMU_NEEDS_TOOL');
    }

    let chosen = await chooseInstalledFmuBinary(fmuRoot, description, { modelIdentifier: interfaceModelIdentifier(description, fmuInterface) });
    let platformBinaryPath = chosen.error ? null : resolve(fmuRoot, ...chosen.relativePath.split('/'));
    // A build here is the node's interface's: named by the identifier its sources are built as (that interface's, or the other's when only
    // the other lists sources), so a build for the other interface under another identifier is not run in its place.
    const buildInformation = await installedBuildInformation(fmuRoot, description, fmuInterface);
    const builtAs = { modelIdentifier: buildInformation?.modelIdentifier ?? interfaceModelIdentifier(description, fmuInterface) };
    // Built from its sources on request, it runs in place of its own binary until Use its own binary (stage 5).
    const preferred = chosen.error ? null : await currentBuildFor(fmuDirectory, await installedArchiveSha256(fmuRoot), undefined, { preferredOnly: true, ...builtAs });
    if (preferred) {
        chosen = { relativePath: `fmuBuilds/${preferred.record.key}/${preferred.record.library}`, bytes: preferred.library };
        platformBinaryPath = preferred.libraryPath;
    } else if (chosen.error) {
        // Built here from its sources (docs/proposals/sourceFmuImport.md, stage 3): the build kept on this computer for its archive,
        // checked against its SHA-256. The project and the installed FMU stay as they came.
        const built = await currentBuildFor(fmuDirectory, await installedArchiveSha256(fmuRoot), undefined, builtAs);
        if (built) {
            chosen = { relativePath: `fmuBuilds/${built.record.key}/${built.record.library}`, bytes: built.library };
            platformBinaryPath = built.libraryPath;
        } else if (buildInformation) {
            throw new FmiResolutionError('fmiResolver.needsBuild', { name: description.modelName, problem: chosen.problem ?? chosen.error }, 'FMU_NEEDS_BUILD');
        } else {
            throw new FmiResolutionError('fmiResolver.platformMissing', { name: description.modelName, guid, problem: chosen.problem ?? chosen.error }, 'FMU_PLATFORM_MISSING');
        }
    }
    const contentHash = createHash('sha256').update(chosen.bytes).digest('hex');

    const inputVariables = description.variables.filter((variable) => variable.causality === 'input' || variable.causality === 'parameter');
    const outputVariables = description.variables.filter((variable) => variable.causality === 'output');
    const inputKeys = keyByVariableName(inputVariables, 'input');
    const outputKeys = keyByVariableName(outputVariables, 'output');

    // Each input or parameter is bound to a state or a shared parameter (the driver sets it from them), given a value of its
    // own (`kind: "value"`, set once when the run starts), or left out, when the FMU keeps its own start value for it.
    const bindings = Array.isArray(implementation.bindings) ? implementation.bindings : [];
    const validInputKeys = new Set(inputKeys.values());
    const bindingByKey = new Map();
    for (const binding of bindings) {
        if (!validInputKeys.has(binding.key)) {
            throw new FmiResolutionError('fmiResolver.bindingUnknown', { key: binding.key, guid }, 'FMU_BINDING_UNKNOWN');
        }
        if (bindingByKey.has(binding.key)) throw new FmiResolutionError('fmiResolver.bindingTwice', { key: binding.key, guid }, 'FMU_BINDING_DUPLICATE');
        bindingByKey.set(binding.key, binding);
    }
    const boundInputs = [];
    const boundTransforms = [];
    const givenVariables = [];
    for (const variable of inputVariables) {
        const binding = bindingByKey.get(inputKeys.get(variable.name));
        if (binding?.kind === 'value') {
            if (typeof binding.value !== 'number' || !Number.isFinite(binding.value)) {
                throw new FmiResolutionError('fmiResolver.valueNotNumber', { name: description.modelName, causality: variable.causality, variable: variable.name, value: JSON.stringify(binding.value) }, 'FMU_VALUE_INVALID');
            }
            givenVariables.push(variable);
        } else if (binding) {
            boundInputs.push(variable);
            boundTransforms.push(validateBindingTransform(binding.transform, variable, description.modelName));
        } else if (variable.start === undefined || !Number.isFinite(variable.start)) {
            throw new FmiResolutionError('fmiResolver.startMissing', { name: description.modelName, causality: variable.causality, variable: variable.name }, 'FMU_BINDING_MISSING');
        }
    }
    // A value of its own goes to the engine as a value binding, which fills the given variable's port when the run starts. A part in
    // use as its fitted version keeps its transforms, which the engine's lowering applies to the equations' inputs (src/fittedParts.cpp).
    const keepTransforms = fittedInUse(implementation);
    const engineBindings = bindings.map(({ transform, ...rest }) => rest.kind === 'value' ? { key: rest.key, kind: 'value', value: rest.value }
        : (keepTransforms && transform ? { ...rest, transform } : rest));

    const outputs = Array.isArray(implementation.outputs) ? implementation.outputs : [];
    const declaredOutputKeys = new Set(outputs.map((output) => output.key));
    for (const variable of outputVariables) {
        const key = outputKeys.get(variable.name);
        if (!declaredOutputKeys.has(key)) {
            throw new FmiResolutionError('fmiResolver.outputMissing', { guid, variable: variable.name, key }, 'FMU_OUTPUT_MISSING');
        }
    }
    const validOutputKeys = new Set(outputKeys.values());
    for (const output of outputs) {
        if (!validOutputKeys.has(output.key)) {
            throw new FmiResolutionError('fmiResolver.outputUnknown', { key: output.key, guid }, 'FMU_OUTPUT_UNKNOWN');
        }
    }

    if (modelExchange) {
        return resolveModelExchange({
            implementation, description, fmuDirectory, fmuRoot, guid, version, contentHash, chosen, platformBinaryPath,
            inputKeys, outputKeys, outputVariables, outputs, boundInputs, boundTransforms, givenVariables, engineBindings
        });
    }

    const source = generateGlue({
        description, binaryPath: packagesRelative(fmuDirectory, platformBinaryPath), binaryRelativePath: chosen.relativePath,
        resources: await resourceLocation(fmuDirectory, fmuRoot, description.fmiVersion), guid, version, contentHash, inputKeys, outputKeys, boundInputs, boundTransforms, givenVariables
    });

    // Every FMU output is algebraic (see the file header comment), so this resolver marks each one
    // setsValue itself rather than requiring the user to author that -- an FMU import couldn't
    // mean anything else.
    const setsValueOutputs = outputs.map((output) => ({ ...output, setsValue: true }));

    return {
        ...implementation,
        kind: 'cpp',
        providerApiVersion: 1,
        source,
        bindings: engineBindings,
        outputs: setsValueOutputs
    };
}

// An FMU imported for Model Exchange as the engine runs it (docs/proposals/modelExchange.md, Engine shape): a node with events
// (`withEvents`), whose program reads each continuous state through an input bound to the node's own Rate state and gives its derivative as
// that state's rate; an output that is a continuous state, written to that same state, is the state itself; every other output is a
// value worked out at every stage (`stageValue`), with the inputs it depends on instantly (`dependsOn`, from the FMU's declared output
// dependencies, every input when it declares none), by which the engine orders them and refuses a ring.
async function resolveModelExchange({ implementation, description, fmuDirectory, fmuRoot, guid, version, contentHash, chosen, platformBinaryPath,
    inputKeys, outputKeys, outputVariables, outputs, boundInputs, boundTransforms, givenVariables, engineBindings }) {
    const states = continuousStateKeys(description);
    const fileStates = new Map((Array.isArray(implementation.states) ? implementation.states : []).map((entry) => [entry?.key, entry]));
    const programKeys = new Set([...inputKeys.values(), ...outputKeys.values()]);
    for (const state of states) {
        const entry = fileStates.get(state.key);
        if (!entry || entry.stateId === undefined || entry.stateId === null) {
            throw new FmiResolutionError('fmiResolver.stateMissing', { name: description.modelName, variable: state.name, key: state.key }, 'FMU_STATE_MISSING');
        }
        for (const key of [modelExchangeStateInputKey(state.key), modelExchangeRateKey(state.key)]) {
            if (programKeys.has(key)) throw new FmiResolutionError('fmiResolver.keyCollisionInput', { name: state.name, other: key, key }, 'FMU_KEY_COLLISION');
        }
    }
    const stateIdOf = new Map(states.map((state) => [state.valueReference, fileStates.get(state.key).stateId]));
    const dependencies = description.modelExchange.outputDependencies ?? {};
    const inputNames = new Set(boundInputs.filter((variable) => variable.causality === 'input').map((variable) => variable.name));
    const stageOutputs = [];
    // Each rate's dependencies (stage 4), from its <Derivatives> / <ContinuousStateDerivative> entry: the inputs and the FMU's own states it
    // depends on, by which the Stiff methods' Jacobian pattern and the FMU's directional derivatives are narrowed; none declared, every one.
    const declaredKeys = (declared) => [
        ...declared.filter((name) => inputNames.has(name)).map((name) => inputKeys.get(name)),
        ...states.filter((state) => declared.includes(state.name)).map((state) => modelExchangeStateInputKey(state.key))
    ];
    const engineOutputs = states.map((state) => ({
        key: modelExchangeRateKey(state.key), stateId: fileStates.get(state.key).stateId,
        ...(Array.isArray(state.dependencies) ? { dependsOn: declaredKeys(state.dependencies) } : {})
    }));
    const stageDependencies = [];
    for (const output of outputs) {
        const variable = outputVariables.find((entry) => outputKeys.get(entry.name) === output.key);
        // An output that is a continuous state, written to that state: the state itself, read by others at the stage's values.
        if (stateIdOf.get(variable.valueReference) === output.stateId) continue;
        // The inputs and the FMU's own states it depends on at the same instant: a reader of the output reads them through it (the Stiff
        // methods' Jacobian pattern, wholeModelIntegration.cpp stageReads); none declared means every input and every state.
        const declared = dependencies[variable.name];
        const dependsOn = [
            ...(declared === null || declared === undefined ? [...inputNames] : declared.filter((name) => inputNames.has(name))).map((name) => inputKeys.get(name)),
            ...states.filter((state) => declared === null || declared === undefined || declared.includes(state.name)).map((state) => modelExchangeStateInputKey(state.key))
        ];
        stageOutputs.push(variable);
        stageDependencies.push(declared === null || declared === undefined ? null : declared);
        // A discrete output changes only at the FMU's events, which the exact gradient does not differentiate (stage 4).
        engineOutputs.push({ key: output.key, stateId: output.stateId, stageValue: true, dependsOn, ...(variable.variability === 'discrete' ? { discrete: true } : {}) });
    }
    const source = generateModelExchangeGlue({
        description, binaryPath: packagesRelative(fmuDirectory, platformBinaryPath), binaryRelativePath: chosen.relativePath,
        resources: await resourceLocation(fmuDirectory, fmuRoot, description.fmiVersion), guid, version, contentHash, inputKeys, outputKeys,
        boundInputs, boundTransforms, givenVariables, stageOutputs, states, stageDependencies
    });
    const { states: _fileStates, interface: _interface, ...rest } = implementation;
    return {
        ...rest,
        kind: 'cpp',
        providerApiVersion: 1,
        withEvents: true,
        source,
        bindings: [...engineBindings, ...states.map((state) => ({ key: modelExchangeStateInputKey(state.key), kind: 'state', stateId: fileStates.get(state.key).stateId }))],
        outputs: engineOutputs
    };
}

// What a variable says of itself, for the node's card: its start value, unit, description and bounds, where it says them.
function variableExtras(variable) {
    return Object.fromEntries(['start', 'unit', 'enumeration', 'description', 'min', 'max'].filter((name) => variable[name] !== undefined).map((name) => [name, variable[name]]));
}

// The binaries an installed FMU carries, by its binaries/ directory names.
async function installedPlatforms(fmuRoot) {
    const entries = await readdir(resolve(fmuRoot, 'binaries'), { withFileTypes: true }).catch(() => []);
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

// The installed FMU's archive, as a project keeps it (stage 8): its SHA-256 and size.
async function archiveFacts(fmuDirectory, guid, version) {
    const archive = await installedFmuArchive(fmuDirectory, guid, version).catch(() => null);
    return archive ? { archiveSha256: archive.sha256, archiveBytes: archive.buffer.length } : {};
}

// The SHA-256 of the archive an FMU was installed from (its fmuMeta.json, or its archive.fmu for an older install).
async function installedArchiveSha256(fmuRoot) {
    const meta = JSON.parse(await readFile(resolve(fmuRoot, 'fmuMeta.json'), 'utf8').catch(() => '{}'));
    if (meta.archiveSha256) return meta.archiveSha256;
    const archive = await readFile(resolve(fmuRoot, 'archive.fmu')).catch(() => null);
    return archive ? createHash('sha256').update(archive).digest('hex') : null;
}

// What an installed FMU says about building it from its sources, for About this FMU: without the configuration's file lists. Null when
// it says nothing.
async function installedBuildSummary(fmuRoot, description) {
    const build = await installedBuildInformation(fmuRoot, description);
    if (!build) return null;
    const { configuration, ...summary } = build;
    return summary;
}

// For each interface the FMU offers, whether a node running it in that interface runs here (a binary of its own named by that
// interface's identifier, or a build here named as that interface's sources build) and, when not, whether Konjugate can build it: an
// FMU whose interfaces name different identifiers may run here in one and need building in the other.
async function runsHereByInterface(fmuDirectory, fmuRoot, description, archiveSha256) {
    const entries = [];
    for (const fmuInterface of fmuInterfaces(description)) {
        const own = await chooseInstalledFmuBinary(fmuRoot, description, { modelIdentifier: interfaceModelIdentifier(description, fmuInterface) });
        const build = await installedBuildInformation(fmuRoot, description, fmuInterface);
        const modelIdentifier = build?.modelIdentifier ?? interfaceModelIdentifier(description, fmuInterface);
        const runsHere = !own.error || Boolean(await currentBuildFor(fmuDirectory, archiveSha256, undefined, { modelIdentifier }));
        entries.push([fmuInterface, { runsHere, buildable: Boolean(build && !build.problems.length) }]);
    }
    return Object.fromEntries(entries);
}

// The card's "About this FMU" (docs/proposals/fmuImportWorkflow.md, stage 3): what the FMU says of itself and how it runs here.
function fmuAbout(description, platforms, chosen, build = null, built = null) {
    return Object.fromEntries(Object.entries({
        modelName: description.modelName,
        fmiVersion: description.fmiVersion,
        description: description.description,
        author: description.author,
        version: description.version,
        copyright: description.copyright,
        license: description.license,
        generationTool: description.generationTool,
        generationDateAndTime: description.generationDateAndTime,
        defaultExperiment: description.defaultExperiment,
        coSimulation: description.coSimulation,
        // Its Model Exchange flags (docs/proposals/modelExchange.md), for About this FMU; the model structure is the ports' own.
        modelExchange: description.modelExchange ? Object.fromEntries(['needsCompletedIntegratorStep', 'canGetAndSetFMUState', 'canSerializeFMUState',
            'canBeInstantiatedOnlyOncePerProcess', 'providesDirectionalDerivatives', 'numberOfEventIndicators'].map((name) => [name, description.modelExchange[name]])) : undefined,
        canGetAndSetFMUState: description.canGetAndSetFMUState,
        platforms,
        runsHere: !chosen.error || Boolean(built),
        build: build ?? undefined,
        // Built here from its sources (stage 3): with which compiler and when, for About this FMU.
        built: built ? { banner: built.record.banner, builtAt: built.record.builtAt, recipe: built.record.recipe?.name ?? null } : undefined,
        hasOwnBinary: !chosen.error
    }).filter(([, value]) => value !== undefined));
}

// An installed FMU's ports as a node's implementation names them: each input or parameter, which the node must bind
// to a state or a shared parameter, and each output, which sets a state of the node. For the canvas, so a user can wire
// an FMU into a node without writing the keys by hand, and to say how it runs here. Returns { name, fmiVersion, interfaces,
// inputs: [{ key, name, causality, type, variability }], outputs: [{ key, name, type }], notExposed: [{ name, causality,
// type }], binary } -- binary the sentence describeChosenBinary gives (which file runs, or why none can); interfaces ['coSimulation',
// 'modelExchange'] as offered; and for an FMU offering Model Exchange, modelExchange: { continuousStates: [{ key, name, start?, unit?,
// description?, outputKey? }], numberOfEventIndicators, instantInputs: { output key: [input keys] } }.
export async function describeInstalledFmuPorts(fmuDirectory, guid, version) {
    if (!fmuDirectory) throw new FmiResolutionError('fmiResolver.directoryMissing', {}, 'FMU_DIRECTORY_MISSING');
    if (typeof guid !== 'string' || !guid || typeof version !== 'string' || !versionPattern.test(version)) {
        throw new FmiResolutionError('fmiResolver.referenceNamed', {}, 'FMU_REFERENCE_INVALID');
    }
    const fmusRoot = resolve(fmuDirectory, 'fmus');
    const fmuRoot = resolve(fmusRoot, guid, version);
    if (!fmuRoot.startsWith(`${fmusRoot}${sep}`)) throw new FmiResolutionError('fmiResolver.unsafePath', {}, 'FMU_REFERENCE_INVALID');
    let xmlText;
    try {
        xmlText = await readFile(resolve(fmuRoot, 'modelDescription.xml'), 'utf8');
    } catch {
        throw new FmiResolutionError('fmiResolver.notInstalled', { guid, version }, 'FMU_NOT_INSTALLED');
    }
    const description = parseModelDescription(xmlText);
    const inputVariables = description.variables.filter((variable) => variable.causality === 'input' || variable.causality === 'parameter');
    const outputVariables = description.variables.filter((variable) => variable.causality === 'output');
    const inputKeys = keyByVariableName(inputVariables, 'input');
    const outputKeys = keyByVariableName(outputVariables, 'output');
    const chosen = await chooseInstalledFmuBinary(fmuRoot, description);
    const archiveSha256 = await installedArchiveSha256(fmuRoot);
    const kept = await currentBuildFor(fmuDirectory, archiveSha256);
    // The build that runs: the only way it runs with no binary of its own, else the one the person chose (stage 5).
    const built = kept && (chosen.error || kept.preferred) ? kept : null;
    // The interfaces it offers, and for Model Exchange each continuous state the node gets a Rate state for (with the output that is that
    // state, when one is), and how many event indicators it has.
    const states = description.modelExchange ? continuousStateKeys(description) : [];
    const modelExchange = description.modelExchange ? {
        continuousStates: states.map((state) => ({
            key: state.key, name: state.name,
            ...Object.fromEntries(['start', 'unit', 'description'].filter((name) => state[name] !== undefined).map((name) => [name, state[name]])),
            ...(outputVariables.some((variable) => variable.valueReference === state.valueReference)
                ? { outputKey: outputKeys.get(outputVariables.find((variable) => variable.valueReference === state.valueReference).name) } : {})
        })),
        numberOfEventIndicators: description.modelExchange.numberOfEventIndicators,
        // Each output that is not a continuous state, by its key: the inputs it depends on at the same instant, by their keys (every input
        // when the FMU declares none), as the engine orders and solves them; a ring of them across nodes is a loop (SSP export says so).
        instantInputs: Object.fromEntries(outputVariables
            .filter((variable) => !states.some((state) => state.valueReference === variable.valueReference))
            .map((variable) => {
                const declared = description.modelExchange.outputDependencies?.[variable.name];
                const inputs = inputVariables.filter((input) => input.causality === 'input' && (declared === null || declared === undefined || declared.includes(input.name)));
                return [outputKeys.get(variable.name), inputs.map((input) => inputKeys.get(input.name))];
            }))
    } : null;
    return {
        name: description.modelName, fmiVersion: description.fmiVersion,
        interfaces: fmuInterfaces(description),
        ...(modelExchange ? { modelExchange } : {}),
        inputs: inputVariables.map((variable) => ({
            key: inputKeys.get(variable.name), name: variable.name, causality: variable.causality, type: variable.type, variability: variable.variability,
            ...variableExtras(variable)
        })),
        outputs: outputVariables.map((variable) => ({ key: outputKeys.get(variable.name), name: variable.name, type: variable.type, ...variableExtras(variable) })),
        notExposed: description.notExposed,
        ...(description.units?.length ? { units: description.units } : {}),
        ...(description.enumerations?.length ? { enumerations: description.enumerations } : {}),
        binary: built ? t(chosen.error ? 'fmiResolver.runsBuild' : 'fmiResolver.runsBuildInPlace', { library: built.record.library }) : describeChosenBinary(chosen, description.fmiVersion),
        about: {
            ...fmuAbout(description, await installedPlatforms(fmuRoot), chosen, await installedBuildSummary(fmuRoot, description), built),
            ...(kept ? { buildKept: true } : {}),
            byInterface: await runsHereByInterface(fmuDirectory, fmuRoot, description, archiveSha256),
            ...await archiveFacts(fmuDirectory, guid, version)
        }
    };
}

// An escape (which could spell any name), an implementation or a requirement handled here, looked for in one pass over the text: five
// searches in turn took 85 ms for a 62 MB model, this one 20 ms.
const mayNeedFmuResolution = new RegExp(`\\\\u|"(?:implementation|${[fmuStartValuesRequirement, fmuAttachmentsRequirement, bindingTransformsRequirement].join('|')})"`);

// The document-walk counterpart to pluginResolver.mjs's resolveInstalledPlugins, scoped to node
// implementations only -- `kind: "fmi"` is only ever valid there (see docs/projectSchema.md), not
// on an edge or source term. Kept as its own pass rather than folded into resolveInstalledPlugins
// (a different storage layout, a different resolver, the same "resolve before validate" shape);
// src/engineAdapter.mjs runs both passes before every validate/run.
// `owned`: `content` is the caller's own document, changed in place and given back as a document (resolveReferencesInDocument).
export async function resolveInstalledFmus(content, { fmuDirectory } = {}, { owned = false } = {}) {
    // Text naming no implementation and none of the requirements handled here is given back as it is, unread: a large model is not parsed
    // for nothing (the engine prepares the project it is given, docs/proposals/engineCommandLine.md, stage 2).
    if (typeof content === 'string' && !mayNeedFmuResolution.test(content)) return content;
    const document = typeof content === 'string' ? JSON.parse(content) : owned ? content : structuredClone(content);
    let changed = false;
    // An FMU that may be loaded only once in a process (canBeInstantiatedOnlyOncePerProcess) cannot be two nodes: refused, naming them.
    const byFmu = new Map();
    // A switched-off node is not run (FMI review #5): its FMU is not looked for, so one missing from this library does not stop the model,
    // and it is not a second instance. It reaches the engine without its FMU, as a node whose states nothing sets, switched off.
    for (const node of document.nodes ?? []) {
        if (node.enabled !== false || node.implementation?.kind !== 'fmi') continue;
        delete node.implementation;
        changed = true;
    }
    for (const node of document.nodes ?? []) {
        if (node.implementation?.kind !== 'fmi' || typeof node.implementation.fmuId !== 'string') continue;
        const key = `${node.implementation.fmuId}@${node.implementation.fmuVersion}`;
        byFmu.set(key, [...(byFmu.get(key) ?? []), node]);
    }
    for (const nodes of byFmu.values()) {
        if (nodes.length < 2 || !fmuDirectory) continue;
        const { fmuId, fmuVersion } = nodes[0].implementation;
        const fmusRoot = resolve(fmuDirectory, 'fmus');
        const fmuRoot = resolve(fmusRoot, fmuId, fmuVersion);
        if (!fmuRoot.startsWith(`${fmusRoot}${sep}`)) continue;
        const xmlText = await readFile(resolve(fmuRoot, 'modelDescription.xml'), 'utf8').catch(() => null);
        const description = xmlText ? parseModelDescription(xmlText) : null;
        // Read from the element of the interface each node runs (an FMU may allow one copy in Model Exchange and many in Co-Simulation).
        const flags = (node) => description?.[chosenFmuInterface(description, node.implementation.interface)];
        if (description && nodes.some((node) => flags(node)?.canBeInstantiatedOnlyOncePerProcess)) {
            throw new FmiResolutionError('fmiResolver.oncePerProcess', {
                name: description.modelName, count: String(nodes.length), nodes: nodes.map((node) => `'${node.name ?? node.id}'`).join(', ')
            }, 'FMU_ONCE_PER_PROCESS');
        }
    }
    for (const node of document.nodes ?? []) {
        if (node.implementation?.kind !== 'fmi') continue;
        changed = true;
        node.implementation = await resolveFmiSource(node.implementation, fmuDirectory);
    }
    // Start values are the host's to apply, here: the engine never sees the requirement (src/nodeProgram.mjs).
    // So are the FMUs a project keeps (stage 8): installed in the library when the project was opened, and binding transforms
    // (docs/proposals/ssp.md, stage 2), generated into the node provider's C++ source above.
    const handled = new Set([fmuStartValuesRequirement, fmuAttachmentsRequirement, bindingTransformsRequirement]);
    if (Array.isArray(document.requires) && document.requires.some((entry) => handled.has(entry))) {
        changed = true;
        document.requires = document.requires.filter((entry) => !handled.has(entry));
        if (!document.requires.length) delete document.requires;
    }
    if (owned && typeof content !== 'string') return document;
    return changed ? JSON.stringify(document) : (typeof content === 'string' ? content : JSON.stringify(document));
}
