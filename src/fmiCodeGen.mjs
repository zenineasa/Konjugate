/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Generates the C++ model source for an FMU export: a class implementing
// konjugate/simulationModel.hpp's SimulationModel contract (engine/include/konjugate/
// simulationModel.hpp), compiled and linked against engine/src/fmiGlue.cpp (the FMI 2.0
// Co-Simulation C API implementation) or engine/src/fmi3Glue.cpp (FMI 3.0, the same source with
// its identity constants appended by src/fmiExport.mjs) by the engine's `buildSharedLibrary` command. See
// docs/codeExport.md for the FMU export's scope and src/fmiExport.mjs for the orchestration
// (modelDescription.xml generation, invoking the engine build, zipping the result).
//
// Reuses src/codeExport.mjs's graph-building and expression-transpiling machinery wholesale --
// the same buildModel()/emitExpression()/collectProviders() already fidelity-tested for the plain
// C++/Python export -- rather than re-deriving it. The one real difference from the plain export:
// a live parameter (mode: "live") is exposed here as a genuine FMI input (fmi2SetReal between
// doStep calls is a real runtime control stream, unlike a standalone program with no host
// attached), instead of being baked to a constant.

import { resetArrayLoopNames } from './arrayLoops.mjs';
import { arrayMemberName, arrayMembers, memberId } from './relationshipArrays.mjs';
import { integrationMethod, methodOf } from './integrationMethods.mjs';
import {
    buildModel, collectProviders, cppExplicitFmuPieces, cppScheduleLines, cppSdkNamespace, cppSdkNodeNamespace, cppStiffFmuPieces, doubleLiteral,
    cppAlgebraicLines, cppAlgebraicTaskLines, cppNodeSubstepLines, hasUpdateRings, emitCppProviderContribution, emitCppRegularContribution, stripLeadingCppInclude,
    arrayProgramTableLines, cppFittedStartLines, cppProgramAdvanceLines, cppProgramInstantLines, cppProgramStartLines, emitCppNodeProgram, programEntries, programRuntimeCpp,
    cppOncePerStepLines, emitCppNodeProvider, refuseFmuNodes, shareProgramInstances, symbolText, updateStateIndexes, cppResetDeclarations, cppResetBoundaryLines,
    cppResetEndLines, hasRelationshipResets, hasResets, cppNodeResetPieces, cppResetBeforeCommitLines, cppNoinlineDefinition, withAsInterpretedDefinition,
    cppInstantStepEndLines, cppInstantSubstepLines, emitExpression, cppOperators, cppRuntimePowerOperators, instantProgramEmitter
} from './codeExport.mjs';
import { instantSolveCpp, linearSolveCpp, resetsCpp } from './integratorSources.mjs';
import { cppFmuStartProjectionLines, cppDerivedLines, cppDerivedProjection, cppInstantBlockView, cppInstantLines, cppInstantStepEvents, cppUpdateRingSolver, instantSettingsOf } from './constraintExport.mjs';
import { toleranceOf } from './integrationMethods.mjs';
import { nodeConditionParameters } from './conditions.mjs';
import { LocalizedError, messagePart } from './i18n.mjs';
import { fittedForExport } from './fittedLowering.mjs';
import { programSdkCpp } from './programSdkSources.mjs';
import { programSourceVersion } from './providerTemplate.mjs';

// Where a parameter variable's value is kept: a member of its own, or its place in an array's column the FMU keeps.
export const storageOf = (variable) => variable.storage ?? `parameterValue_${variable.valueReference}`;
// The columns of each member's own parameters the FMU keeps (codeExport.mjs's buildPatternArrayPlan), one value a member, each starting at
// the member's value; a member that is not one (detached, at a hole) keeps a place it never reads.
export const arrayColumnMembers = (model) => (model.patternArrays ?? []).flatMap((array) => array.perMemberColumns.filter((column) => column.own)
    .map((column) => `    std::vector<double> ${column.own.storage} = { ${column.values.map((value) => doubleLiteral(Number(value ?? 0))).join(', ')} };`));

// The symbols of every term, and of a node's own program (in the current format or the older one), that a parameter can reach.
const resetHeldMember = (nodeIndex) => `resetHeld${nodeIndex}_`;
// The parts of an algebraic state's equation and the conditions homed on the node (src/constraintExport.mjs) read parameters as any term does.
const symbolOwners = (plan) => [...plan.algebraic, ...plan.oncePerStep, ...plan.contributions, ...(plan.nodeProvider ? [plan.nodeProvider] : []), ...(plan.resets ?? []), ...(plan.residualParts ?? [])];
const patternOwners = (model) => (model.patternArrays ?? []).flatMap((array) => [...(array.equationTemplate ? [array.equationTemplate] : []), ...array.resets]);
// The derived conditions of a reduced model (index reduction, stage 7) read their own symbols: a parameter only the condition as written
// reads (a pendulum's rod length, gone from the last level once differentiated) is still the model's, settable as every other.
const derivedOwners = (model) => (model.instant?.reduction ? [{ symbols: model.instant.reduction.info }] : []);
export const allSymbolOwners = (model) => [...model.nodePlans.flatMap(symbolOwners), ...(model.relationshipResets ?? []), ...patternOwners(model), ...derivedOwners(model)];

// Assigns a stable FMI valueReference to every state (as an "output") and every parameter --
// live (mode: "live") as causality="input"/variability="continuous", constant otherwise as
// causality="parameter"/variability="tunable" -- deduped by parameter id since the same parameter
// can appear in more than one contribution's bindings. States come first, matching
// codeExport.mjs's own global state index order, so downstream tooling that already understands
// that ordering needs no new mapping. Unlike the plain export (which always bakes every
// parameter to a constant, since a standalone program has no runtime control stream), *every*
// parameter here becomes a real, settable FMI variable: fmi2SetReal between fmi2DoStep calls is
// exactly the runtime control stream a live parameter needs, and there's no reason a constant
// parameter can't also be exposed for a host to tune -- it just defaults to never being touched,
// reproducing the same constant behavior as today unless a host deliberately changes it.
//
// FMI requires every variable's name to be unique. A parameter is named by its symbol, and two relationships can each have
// their own parameter with the same symbol (a spring's "mass" and a damper's "mass"): those, and only those, are named by
// their relationship or node as well ("Spring force.mass"), as a state is ("Node.State"). Any name still used twice (two nodes
// of the same name, say) gets its value reference after it. The generated source never names a variable, so this changes
// modelDescription.xml alone.
// `parameterIds` holds, per parameter variable, the parameter it was made from (null for a shared parameter, which no one owner has).
function uniqueVariableNames(document, stateVariables, parameterVariables, parameterIds) {
    const ownerNames = new Map();
    for (const owner of [...(document.edges ?? []), ...(document.nodes ?? [])]) {
        const terms = [owner, ...(owner.sourceTerms ?? [])];
        for (const term of terms) for (const parameter of term.parameters ?? []) ownerNames.set(parameter.id, owner.name);
        // A condition's own parameters (docs/proposals/algebraicConstraints.md) are named after its owner and the condition ("Bob.Rod length.L"),
        // so two pendulums' rods, or a rod's L beside a term's L on one node, are told apart by name.
        for (const condition of owner.conditions ?? []) {
            for (const parameter of condition.parameters ?? []) ownerNames.set(parameter.id, condition.name ? `${owner.name}.${condition.name}` : owner.name);
        }
    }
    for (const array of document.relationshipArrays ?? []) {
        const def = array.definition ?? {};
        const parameters = [...(def.parameters ?? []), ...(def.resets ?? []).flatMap((reset) => reset.parameters ?? [])];
        for (const parameter of parameters) ownerNames.set(typeof parameter.id === 'string' ? `${array.id}:${parameter.id}` : parameter.id, array.name);
        // A parameter each member has of its own ("member+k"), written out for each member: named after its member, as the relationship it
        // stands for names it (expandMember's name), read from the entry without making the member.
        const offsets = parameters.map((parameter) => /^member\+([1-9][0-9]*)$/.exec(parameter.id ?? '')).filter(Boolean).map((match) => Number(match[1]));
        if (!offsets.length) continue;
        for (const member of arrayMembers(array)) {
            const name = arrayMemberName(array, member);
            for (const offset of offsets) ownerNames.set(member.id + offset, name);
        }
    }
    const count = (variables) => variables.reduce((counts, variable) => counts.set(variable.name, (counts.get(variable.name) ?? 0) + 1), new Map());
    const symbols = count(parameterVariables);
    parameterVariables.forEach((variable, index) => {
        const owner = ownerNames.get(parameterIds[index]);
        if (symbols.get(variable.name) > 1 && owner) variable.name = `${owner}.${variable.name}`;
    });
    const all = [...stateVariables, ...parameterVariables];
    const names = count(all);
    for (const variable of all) if (names.get(variable.name) > 1) variable.name = `${variable.name} [${variable.valueReference}]`;
}

// A shared parameter is one variable however many terms use it: resolveSharedParameters gives each term its own copy, under the
// term parameter's own id, so the copies are told apart from the unresolved document's links (`linkedSharedParameter`) and share
// the shared parameter's value reference, symbol and value.
export function assignValueReferences(model, document, linkedSharedParameter) {
    const stateVariables = [];
    let nextValueReference = 0;
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) {
            stateVariables.push({
                valueReference: nextValueReference, causality: 'output', variability: 'continuous',
                name: `${plan.node.name}.${state.name}`, unit: state.unit ?? '', start: state.initialValue ?? 0,
                // Which state of the model it is, so a run of the model can be compared with the FMU's outputs by name (the export
                // dialog's Try it as a node, docs/proposals/fmuImportWorkflow.md stage 7); not written into the FMU.
                nodeId: plan.node.id, stateId: state.id
            });
            nextValueReference += 1;
        }
    }

    const parameterVariables = [];
    const parameterValueReferences = new Map(); // parameter.id -> valueReference
    const sharedValueReferences = new Map(); // sharedParameter.id -> valueReference
    const sharedById = new Map((document.sharedParameters ?? []).map((shared) => [shared.id, shared]));
    const ownerParameterIds = [];
    const visitSymbols = (symbols) => {
        for (const value of symbols.values()) {
            const parameter = value.parameter;
            // A parameter that follows a stored schedule is computed inside the FMU from its samples,
            // as the engine computes it, so it is not an FMI variable a host sets.
            if (!parameter || value.schedule !== undefined || parameterValueReferences.has(parameter.id)) continue;
            if (value.kind === 'perMemberParam') continue;
            const sharedId = linkedSharedParameter.get(parameter.id);
            if (sharedValueReferences.has(sharedId)) {
                parameterValueReferences.set(parameter.id, sharedValueReferences.get(sharedId));
                continue;
            }
            const shared = sharedById.get(sharedId);
            if (shared) sharedValueReferences.set(sharedId, nextValueReference);
            parameterValueReferences.set(parameter.id, nextValueReference);
            ownerParameterIds.push(shared ? null : parameter.id);
            const live = parameter.mode === 'live';
            parameterVariables.push({
                valueReference: nextValueReference, causality: live ? 'input' : 'parameter', variability: live ? 'continuous' : 'tunable',
                name: shared?.symbol ?? parameter.symbol, unit: parameter.unit ?? '', start: parameter.value ?? 0
            });
            nextValueReference += 1;
        }
    };
    // A parameter of each member's own (an array's column the FMU keeps, codeExport.mjs's buildPatternArrayPlan) is one variable for each
    // member, met where the expanded model meets that member's relationship: at each node, its members in the order its loop adds them
    // (the node's table of members, which is the expanded model's order), and at the resets, member by member. So each has the value
    // reference, name, start and causality the expanded model's FMU gives it, and is kept at its place in the column.
    const visitMember = (symbols, array, memberIndex) => {
        for (const value of symbols.values()) {
            const own = value.kind === 'perMemberParam' ? array.perMemberColumns[value.colIndex].own : null;
            if (!own) {
                visitSymbols(new Map([[null, value]]));
                continue;
            }
            const id = memberId(array, memberIndex) + own.offset;
            if (parameterValueReferences.has(id)) continue;
            parameterValueReferences.set(id, nextValueReference);
            ownerParameterIds.push(id);
            parameterVariables.push({
                valueReference: nextValueReference, causality: own.live ? 'input' : 'parameter', variability: own.live ? 'continuous' : 'tunable',
                name: own.symbol, unit: own.unit, start: Number(array.perMemberColumns[value.colIndex].values[memberIndex] ?? 0),
                storage: `${own.storage}[${memberIndex}]`
            });
            nextValueReference += 1;
        }
    };
    const keepsColumns = (array) => array.perMemberColumns.some((column) => column.own);
    for (const plan of model.nodePlans) {
        for (const owner of symbolOwners(plan)) {
            const loop = owner.patternLoop;
            if (!loop || !keepsColumns(loop.arrayPlan)) {
                visitSymbols(owner.symbols);
                continue;
            }
            for (const [, memberIndex, , isTarget] of loop.arrayPlan.nodeMembers[loop.nodePos]) {
                if (loop.directionality === 'directed' && (isTarget ? 'target' : 'source') !== loop.outputRole) continue;
                visitMember(loop.symbols, loop.arrayPlan, memberIndex);
            }
        }
    }
    for (const reset of model.relationshipResets ?? []) visitSymbols(reset.symbols);
    for (const array of model.patternArrays ?? []) {
        if (keepsColumns(array) && array.resets.length) {
            for (const memberIndex of array.activeMemberIndices) for (const reset of array.resets) visitMember(reset.symbols, array, memberIndex);
        }
    }
    for (const owner of patternOwners(model)) visitSymbols(owner.symbols);
    // Every parameter of every condition, however the solver uses it: one read only by a derived condition too, after the others, so theirs
    // keep their value references.
    for (const owner of derivedOwners(model)) visitSymbols(owner.symbols);
    uniqueVariableNames(document, stateVariables, parameterVariables, ownerParameterIds);

    return { stateVariables, parameterVariables, parameterValueReferences };
}

// With ports declared at the top level (docs/proposals/rootPorts.md, stage 4; src/fmuInterface.mjs), the FMU's variables are the
// interface the person declared, and value references follow it: the out ports (and ports both ways) first, in port key order,
// then the in ports, then the exposed parameters, then every other state as an observable local. Renaming a port, or adding a
// state that is not a port, never moves an interface variable's value reference, so a host's connections survive; the outputs
// come first because the FMI 3.0 glue refuses a value set below its output count. `stateVariables` stays in the model's own state
// order (the generated source indexes it), each with its value reference and causality; `parameterVariables` are the exposed
// parameters, one each however many relationships link to it; every other parameter is baked into the source, as the plain export
// bakes it. `exposedText` maps a parameter's id (before shared parameters are resolved) to the member that holds its value.
export function assignInterfaceValueReferences(model, document, fmuInterface, linkedSharedParameter) {
    const outputs = fmuInterface.outputs;
    const inputs = fmuInterface.inputs;
    const valueReferenceOf = new Map();
    let next = 0;
    outputs.forEach((port) => valueReferenceOf.set(port.stateId, next++));
    inputs.forEach((port) => valueReferenceOf.set(port.stateId, next++));
    const parameterVariables = fmuInterface.parameters.map((parameter) => ({
        valueReference: next++, causality: 'parameter', variability: 'tunable', name: parameter.symbol, unit: parameter.unit ?? '', start: parameter.value ?? 0,
        sharedParameterId: parameter.sharedParameterId
    }));
    const portName = new Map([...outputs, ...inputs].map((port) => [port.stateId, port.name]));
    const inputIds = new Set(inputs.map((port) => port.stateId));
    const outputIds = new Set(outputs.map((port) => port.stateId));
    const stateVariables = [];
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) {
            const port = portName.has(state.id);
            if (!port) valueReferenceOf.set(state.id, next++);
            stateVariables.push({
                valueReference: valueReferenceOf.get(state.id),
                causality: inputIds.has(state.id) ? 'input' : outputIds.has(state.id) ? 'output' : 'local',
                variability: 'continuous',
                name: port ? portName.get(state.id) : `${plan.node.name}.${state.name}`, unit: state.unit ?? '', start: state.initialValue ?? 0,
                nodeId: plan.node.id, stateId: state.id
            });
        }
    }
    const all = [...stateVariables, ...parameterVariables];
    const names = all.reduce((counts, variable) => counts.set(variable.name, (counts.get(variable.name) ?? 0) + 1), new Map());
    for (const variable of all) if (names.get(variable.name) > 1) variable.name = `${variable.name} [${variable.valueReference}]`;
    const sharedValueReference = new Map(parameterVariables.map((variable) => [variable.sharedParameterId, variable.valueReference]));
    const exposedText = new Map([...linkedSharedParameter].filter(([, sharedId]) => sharedValueReference.has(sharedId))
        .map(([parameterId, sharedId]) => [parameterId, `parameterValue_${sharedValueReference.get(sharedId)}`]));
    return { stateVariables, parameterVariables, exposedText, outputCount: outputs.length };
}

// Which shared parameter each relationship's or node's parameter (its conditions' too) links to, by the parameter's id, read before the export resolves
// shared parameters into the terms (which takes the link away). A program's binding to a shared parameter is resolved with the
// shared parameter's own id, so that id names itself.
export function linkedSharedParameters(document) {
    const linked = new Map();
    for (const edge of document.edges ?? []) for (const parameter of edge.parameters ?? []) if (parameter.sharedParameterId != null) linked.set(parameter.id, parameter.sharedParameterId);
    for (const array of document.relationshipArrays ?? []) {
        const def = array.definition ?? {};
        const key = (id) => (typeof id === 'string' ? `${array.id}:${id}` : id);
        for (const parameter of def.parameters ?? []) if (parameter.sharedParameterId != null) linked.set(key(parameter.id), parameter.sharedParameterId);
        for (const reset of def.resets ?? []) for (const parameter of reset.parameters ?? []) if (parameter.sharedParameterId != null) linked.set(key(parameter.id), parameter.sharedParameterId);
    }
    for (const node of document.nodes ?? []) {
        for (const term of node.sourceTerms ?? []) for (const parameter of term.parameters ?? []) if (parameter.sharedParameterId != null) linked.set(parameter.id, parameter.sharedParameterId);
        // A node's conditions' parameters are the node's (docs/proposals/algebraicConstraints.md, Conditions and found states).
        for (const parameter of nodeConditionParameters(node)) if (parameter.sharedParameterId != null) linked.set(parameter.id, parameter.sharedParameterId);
        for (const binding of node.implementation?.bindings ?? []) if (binding.kind === 'parameter' && binding.sharedParameterId != null) linked.set(binding.sharedParameterId, binding.sharedParameterId);
    }
    return linked;
}

// The exposed parameters' symbols read the members a host sets; every other parameter keeps the literal it was baked to.
export function rewriteInterfaceParameterSymbols(model, exposedText) {
    for (const contribution of allSymbolOwners(model)) {
        for (const value of contribution.symbols.values()) {
            if (!value.parameter || value.schedule !== undefined) continue;
            const text = exposedText.get(value.parameter.id);
            if (text) value.text = text;
        }
    }
}

// Every parameter symbol entry carries its baked literal text (codeExport.mjs's own export
// target -- a standalone program has no runtime control stream at all) -- overwritten here to
// reference a per-instance mutable member instead, the one place FMU export's codegen genuinely
// diverges from the plain export's.
export function rewriteParameterSymbols(model, parameterValueReferences) {
    // A relationship's resets read its parameters too (docs/proposals/resetAtEvent.md, stage 3).
    for (const contribution of allSymbolOwners(model)) {
        for (const value of contribution.symbols.values()) {
            const parameter = value.parameter;
            if (!parameter || value.schedule !== undefined || value.kind === 'perMemberParam') continue;
            value.text = `parameterValue_${parameterValueReferences.get(parameter.id)}`;
        }
    }
}

function cppNodeStepBlocks(model, providerInfo) {
    return model.nodePlans.map((plan, nodeIndex) => {
        const stateCount = plan.node.states.length;
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const emitContribution = (contribution) => (contribution.implementation
            ? emitCppProviderContribution(contribution, providerInfo.get(contribution))
            : emitCppRegularContribution(contribution));
        const commitLines = plan.node.states.map((state, index) => (
            `        state_[${model.stateRecord.get(state.id).globalIndex}] = state[${index}];`
        )).join('\n');
        // A node's own program adds its rates at each substep, in the current format or the older one; programs that remember advance after each.
        const nodeLines = !plan.nodeProvider ? []
            : plan.nodeProvider.program ? [emitCppNodeProgram(plan.nodeProvider, providerInfo.get(plan.nodeProvider))]
            : [emitCppNodeProvider(plan.nodeProvider, providerInfo.get(plan.nodeProvider))];
        // Its resets (docs/proposals/resetAtEvent.md), as codeExport.mjs writes them: read at the step's start, applied at each substep's end.
        const resets = cppNodeResetPieces(model, plan, nodeIndex);
        return [
            `    // Node: ${plan.node.name}`,
            '    {',
            `        double state[${stateCount}] = { ${seed} };`,
            ...(resets ? resets.startLines : []),
            // Euler or Verlet, as codeExport.mjs writes a node's substeps.
            cppNodeSubstepLines(plan, emitContribution, { nodeLines, afterSubstep: cppProgramAdvanceLines(plan, providerInfo, model), resets,
                atSubstepStart: cppInstantSubstepLines(model, plan, nodeIndex) }),
            cppAlgebraicLines(plan, providerInfo, 'currentTime + globalTimeStep'),
            commitLines,
            ...cppResetBeforeCommitLines(model, plan),
            '    }'
        ].join('\n');
    }).join('\n');
}

// The engine computes every algebraic state once from the initial states (and the parameter values
// the run starts with) before the first step. An FMU host sets parameters after instantiation, so
// settle() runs at construction and again on every setInput until the first doStep. `time`: the run's start time.
export function cppSettleBlocks(model, providerInfo, time = '0.0') {
    return model.nodePlans.filter((plan) => plan.algebraic.length).map((plan) => {
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const commitLines = plan.node.states.map((state, index) => (
            `        state_[${model.stateRecord.get(state.id).globalIndex}] = state[${index}];`
        )).join('\n');
        return [
            `    // Node: ${plan.node.name}`,
            '    {',
            `        double state[${plan.node.states.length}] = { ${seed} };`,
            `        const double nodeTimeStep = globalTimeStep / ${plan.substeps}.0;`,
            `        const double algebraicTime = ${time};`,
            cppAlgebraicTaskLines(plan, providerInfo, { fromInitial: true }),
            commitLines,
            '    }'
        ].join('\n');
    }).join('\n');
}

// A fresh run's start, as the engine's (executionPlan.cpp, applyInitialNodeOutputs): each C++ node program in the older format that gives
// outputs before its first step (NodeProvider::initialOutputs, false by default) has its value-setting outputs written into the states,
// its inputs read from them at time 0. In the engine's order: a node reading another's value-setting output after it, else the plan's.
function cppInitialNodeOutputLines(model, providerInfo) {
    const pending = model.nodePlans.filter((plan) => plan.nodeProvider && !plan.nodeProvider.program);
    const setBy = (plan, stateId) => plan.nodeProvider.outputs.some((output) => output.setsValue && model.stateRecord.get(Number(stateId))?.globalIndex === output.globalIndex);
    const waits = (plan) => plan.nodeProvider.stateBindings.some((binding) => plan.localIndexByStateId.get(binding.stateId) === undefined
        && pending.some((other) => other !== plan && setBy(other, binding.stateId)));
    const ordered = [];
    while (pending.length) {
        const index = Math.max(0, pending.findIndex((plan) => !waits(plan)));
        ordered.push(...pending.splice(index, 1));
    }
    return ordered.map((plan) => {
        const nodeProvider = plan.nodeProvider;
        const info = providerInfo.get(nodeProvider);
        const keys = Array.from(nodeProvider.symbols.keys());
        // Every state as it stands (its own and another node's alike), parameters and the time at the start.
        const values = keys.map((key) => {
            const binding = (nodeProvider.implementation.bindings ?? []).find((item) => item.key === key);
            if (binding && binding.kind !== 'parameter' && binding.kind !== 'time') return `state_[${model.stateRecord.get(binding.stateId).globalIndex}]`;
            return symbolText(nodeProvider.symbols.get(key), 'cpp');
        }).join(', ') || '0.0';
        const keyLiterals = keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")';
        const writes = nodeProvider.outputs.filter((output) => output.setsValue).map((output) => (
            `                if (outputKey == "${output.key}") { if (!std::isfinite(outputValue)) throw std::runtime_error("A computational-node provider produced a non-finite value."); state_[${output.globalIndex}] = outputValue; }`));
        return [
            `        // Node: ${plan.node.name}`,
            '        {',
            '            const double stepTime = startTime_;',
            '            (void)stepTime;',
            `            const double inputValues[] = { ${values} };`,
            `            const std::string_view inputKeys[] = { ${keyLiterals} };`,
            '            konjugate::sdk::v1::NodeOutputCollector nodeOutputs;',
            `            if (${info.instanceVariable}->initialOutputs({startTime_, 0.0, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, nodeOutputs)) {`,
            '                for (const auto& [outputKey, outputValue] : nodeOutputs.gradients()) {',
            ...writes,
            '                (void)outputValue;',
            '                }',
            '            }',
            '        }'
        ].join('\n');
    });
}

// Generates the model's C++ source and the variable list modelDescription.xml needs (same
// valueReferences on both sides, by construction). document must already be flattened
// (stripEdgeGroups(executionProjectDocument(...))), matching every other codeExport.mjs entry
// point. globalTimeStep is read from the model's active run configuration, exactly the way
// generateStandaloneProgram does.
// A run method's name in an export error, said in the reader's language (codeExport.method.*); one it does not know, as it is written.
export const methodName = (method) => (integrationMethod(method) ? messagePart(`codeExport.method.${method}`) : `“${method}”`);

export function generateFmiModel(sourceDocument, { fmuInterface = null, rounding = 'engine' } = {}) {
    // Parts in use as their fitted versions, and those an FMU cannot carry live that have one, written as their equations (src/fittedLowering.mjs).
    const { document } = fittedForExport(sourceDocument, 'cpp');
    refuseFmuNodes(document);
    resetArrayLoopNames();
    if (fmuInterface?.problems?.length) throw new LocalizedError('fmiExport.interfaceProblems', { problems: fmuInterface.problems.join(' ') });
    const linkedSharedParameter = linkedSharedParameters(document);
    const runConfiguration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
    const globalTimeStep = runConfiguration?.globalTimeStep ?? 0.01;
    // An FMU steps with the run's method inside fmi2DoStep/fmi3DoStep, each global step as the engine takes it: Euler node by node, or
    // the whole model at once under Runge–Kutta 4, Adaptive (Dormand–Prince 5(4), Tsit5), Stiff (Rodas4, Rodas5P) or BDF
    // (docs/proposals/integrators.md, Code export; docs/proposals/oneCompilerEveryPlatform.md, recommendation 9). A method this version
    // does not know is refused by name, as code export refuses it, so an FMU is never made with numbers other than the run's.
    const method = methodOf(runConfiguration);
    if (!integrationMethod(method)) throw new LocalizedError('codeExport.unknownMethod', { method });
    const stiff = method === 'rodas4' || method === 'rodas5p' || method === 'bdf';
    const wholeModel = method !== 'nodeByNode';
    const model = buildModel(document, { wholeModel, fmu: true });
    if (wholeModel) {
        // A C++ node program in the older format is stepped on its own, which a whole-model method's FMU cannot do: said with the way out.
        // Read from its source, as collectProviders reads it (which marks a program in the current format only afterwards).
        const older = model.nodePlans.find((plan) => plan.nodeProvider?.implementation.kind === 'cpp'
            && programSourceVersion('cpp', plan.nodeProvider.implementation.source) !== 2);
        if (older) throw new LocalizedError('fmiExport.olderNodeProgramUnder', { node: older.node.name, nodeId: older.node.id, method: methodName(method) });
    }
    // An FMU is a compiled binary -- C++ only; a C++ node program in the older format is written under Euler, node by node.
    const providers = collectProviders(model, 'cpp', { olderCppNodePrograms: true, fmu: true });
    let stateVariables;
    let parameterVariables;
    let outputCount;
    if (fmuInterface) {
        const assigned = assignInterfaceValueReferences(model, document, fmuInterface, linkedSharedParameter);
        ({ stateVariables, parameterVariables, outputCount } = assigned);
        rewriteInterfaceParameterSymbols(model, assigned.exposedText);
    } else {
        const assigned = assignValueReferences(model, document, linkedSharedParameter);
        ({ stateVariables, parameterVariables } = assigned);
        outputCount = stateVariables.length;
        rewriteParameterSymbols(model, assigned.parameterValueReferences);
    }
    // A host's value for an in port is held as its state's value (src/fmuInterface.mjs): kept in a member as well, so starting the
    // programs afresh before the first step, which puts every state back to its start, gives it back.
    const inputVariables = stateVariables.filter((variable) => variable.causality === 'input');
    const stateIndex = new Map(stateVariables.map((variable, index) => [variable.stateId, index]));
    // A program in the older format can carry arbitrary internal state across evaluate() calls with no generic way to serialize it, so
    // a model with one does not support rollback (fmi2Get/SetFMUstate; konjugate/simulationModel.hpp's supportsStateCapture()). A program
    // in the current format keeps its state in declared memory, which the FMU state carries (docs/proposals/programSdkV2.md, Export parity).
    // Under a whole-model method the solver's memory (Rodas4's and Adaptive's controllers, BDF's table, the conditions' latches) is carried
    // in the captured state too, after the programs' memory (docs/proposals/oneCompilerEveryPlatform.md, recommendation 11).
    const supportsStateCapture = providers.every((provider) => provider.program);
    const programs = programEntries(model);
    // A program in the current format, a term's or a node's, is written under every method as code export writes it (evaluated at every
    // stage, advanced after every accepted step, its memory in the FMU state; docs/proposals/oneCompilerEveryPlatform.md, recommendation 10),
    // and refused by name where code export refuses it: its own jacobian() under Stiff or BDF, a clock on a value term under a whole-model
    // method.
    for (const { task } of programs) {
        if (stiff && task.program.ownJacobian) throw new LocalizedError('codeExport.ownJacobian', { entity: task.entity });
        if (wholeModel && task.algebraic && task.program.clock) throw new LocalizedError('codeExport.valueAndClock', { entity: task.entity });
    }

    let providerIndex = 0;
    const providerInfo = new Map();
    const providerBlocks = providers.map((provider) => {
        const namespaceName = `provider${providerIndex}`;
        providerIndex += 1;
        providerInfo.set(provider, { namespaceName, instanceVariable: `${namespaceName}Instance${provider.patternLoop ? 's' : ''}` });
        const source = provider.program
            ? provider.implementation.source.replace(/^#include\s*<konjugate\/sdk\/v2\/program\.hpp>\s*\n/m, '') : stripLeadingCppInclude(provider.implementation.source);
        const tables = arrayProgramTableLines(provider, 'cpp');
        return `namespace ${namespaceName} {\n${source}\n}\n${tables.length ? `\n${tables.join('\n')}\n` : ''}`;
    });
    shareProgramInstances(model, providerInfo);

    // Algebraic and found states (docs/proposals/algebraicConstraints.md, Co-Simulation FMU export): solved inside doStep as the plain C++
    // export solves them.
    const wholeModelPieces = stiff ? cppStiffFmuPieces(model, providers, providerInfo, runConfiguration)
        : wholeModel ? cppExplicitFmuPieces(model, providers, providerInfo, runConfiguration) : null;
    const errorControlled = stiff || method === 'dormandPrince54' || method === 'tsit5';
    // Parts with conditions latched (the pieces above latched them, events being located): the member they read the latches through.
    const instantLatched = Boolean(model.instant?.blocks.some((block) => block.latched));
    const instantMembers = model.instant ? cppInstantLines(model, instantSettingsOf(model, null, runConfiguration, {
        errorControlled, tolerance: toleranceOf(runConfiguration), massMatrix: Boolean(wholeModelPieces?.massMatrix)
    }), { rejects: errorControlled, emit: (node, texts) => emitExpression(node, texts, cppOperators), doubleLiteral, member: true, programs: instantProgramEmitter(model, providerInfo, 'cpp') }) : [];
    // Index reduction (stage 7): the projection onto the derived conditions, as members, at the places the engine projects.
    const derivedMembers = model.instant?.reduction ? cppDerivedLines(model, { emit: (node, texts) => emitExpression(node, texts, cppRuntimePowerOperators), member: true }) : [];
    // The block's code, after the integrators' (it reads linearSolve.hpp, which a stiff method pastes already).
    const instantHeaders = model.instant ? [
        stiff ? '' : `${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n`,
        `${instantSolveCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n`,
        `${cppInstantBlockView}\n`,
        model.instant.reduction ? `${cppDerivedProjection}\n` : '',
        errorControlled ? `${cppInstantStepEvents}\n` : ''
    ].join('') : '';
    // The unknowns at their initial values, and nothing kept, before the start's solve (a host's parameter set before the first step
    // starts the run afresh, as the engine starts one with that value).
    const unknownStarts = model.instant ? model.instant.unknowns.map((index) => `        state_[${index}] = ${doubleLiteral([...model.stateRecord.values()].find((entry) => entry.globalIndex === index).state.initialValue ?? 0)};`) : [];
    const stepBlocks = wholeModel ? wholeModelPieces.body.join('\n') : cppNodeStepBlocks(model, providerInfo);
    const settleBlocks = cppSettleBlocks(model, providerInfo, 'startTime_');

    const factory = (provider) => (provider.isNodeProvider ? 'createNodeProvider' : 'createRelationshipProvider');
    const providerMembers = providers.map((provider) => {
        const info = providerInfo.get(provider);
        if (provider.patternLoop) return `    std::vector<ProgramInstance> ${info.instanceVariable} = std::vector<ProgramInstance>(${provider.patternLoop.arrayPlan.activeCount});`;
        if (provider.program) return `    ProgramInstance ${info.instanceVariable};`;
        return `    decltype(${info.namespaceName}::${factory(provider)}()) ${info.instanceVariable};`;
    }).join('\n');
    const providerInitializers = providers.filter((provider) => !provider.program).map((provider) => {
        const info = providerInfo.get(provider);
        return `        ${info.instanceVariable} = ${info.namespaceName}::${factory(provider)}();\n        ${info.instanceVariable}->initialize({});`;
    }).join('\n');
    const olderNodePrograms = providers.some((provider) => provider.isNodeProvider && !provider.program);
    const initialNodeOutputs = olderNodePrograms ? cppInitialNodeOutputLines(model, providerInfo) : [];
    // The programs started from the initial states, then their clocks' first tick and their Update values, before the run's Updates are
    // settled, as the engine starts a run; again, afresh, when a host sets a parameter before the first step (initialize() reads it).
    // At the run's start time (startAt), a clock's ticks counted from it.
    const instantAtStart = cppProgramInstantLines(model, providerInfo, 'startTime_', false, 'state_', '0.0').filter(Boolean);
    const programStartMethod = programs.length ? [
        '    void startPrograms() {',
        '        state_ = initialState_;',
        ...inputVariables.map((variable) => `        state_[${stateIndex.get(variable.stateId)}] = inputValue_${variable.valueReference};`),
        ...providers.filter((provider) => provider.program).map((provider) => {
            const info = providerInfo.get(provider);
            if (provider.patternLoop) {
                return `        for (auto& instance : ${info.instanceVariable}) {\n            instance.program = ${info.namespaceName}::createProgram();\n            instance.advanced = false;\n        }`;
            }
            return `        ${info.instanceVariable}.program = ${info.namespaceName}::createProgram();\n        ${info.instanceVariable}.advanced = false;`;
        }),
        cppProgramStartLines(model, providerInfo, 'state_', 'startTime_').split('\n').map((line) => `    ${line}`).join('\n'),
        ...(instantAtStart.length ? ['        {', '            const std::vector<double> read = state_;', ...instantAtStart, '        }'] : []),
        '    }',
        ''
    ].join('\n') : '';
    // At the step's end: the clocks that tick, then the programs' values into Update states, reading the states as the engine's update
    // phase reads them (Rate states at the step's end, Update states at its start).
    // Under BDF a clock that changed a program's memory starts its table again at the next global step (cppStiffFmuPieces).
    const instantAtEnd = cppProgramInstantLines(model, providerInfo, 'currentTime + globalTimeStep', method === 'bdf', 'state_', '(currentTime + globalTimeStep) - startTime_').filter(Boolean);
    const programStepEnd = instantAtEnd.length ? [
        '        {',
        '            std::vector<double> read = state_;',
        ...updateStateIndexes(model).map((index) => `            read[${index}] = snapshot[${index}];`),
        ...instantAtEnd,
        '        }'
    ].join('\n') : '';
    // The FMU state: the states, the parameters, and each program's memory, word by word, with whether it has been advanced yet.
    // An array's program: each member's instance in turn, by its index among the active members.
    const eachInstance = (provider, lines) => {
        const info = providerInfo.get(provider);
        if (!provider.patternLoop) return lines(info.instanceVariable).join('\n');
        return [`        for (auto& instance : ${info.instanceVariable}) {`, ...lines('instance').map((line) => `    ${line}`), '        }'].join('\n');
    };
    const programMemoryCapture = providers.filter((provider) => provider.program).map((provider) => eachInstance(provider, (instance) => [
        `        snapshot.push_back(${instance}.advanced ? 1.0 : 0.0);`,
        `        for (std::size_t at = 0; at < ${instance}.memory.size(); at += 8) {`,
        '            double word = 0;',
        `            std::memcpy(&word, ${instance}.memory.data() + at, 8);`,
        '            snapshot.push_back(word);',
        '        }'
    ])).join('\n');
    const programMemoryRestore = providers.filter((provider) => provider.program).map((provider) => eachInstance(provider, (instance) => [
        `        ${instance}.advanced = snapshot[cursor++] != 0.0;`,
        `        for (std::size_t at = 0; at < ${instance}.memory.size(); at += 8) std::memcpy(${instance}.memory.data() + at, &snapshot[cursor++], 8);`
    ])).join('\n');

    const parameterSwitchCases = [
        ...inputVariables.map((variable) => `            case ${variable.valueReference}: inputValue_${variable.valueReference} = value; state_[${stateIndex.get(variable.stateId)}] = value; break;`),
        ...parameterVariables.map((variable) => `            case ${variable.valueReference}: ${storageOf(variable)} = value; break;`)
    ].join('\n');
    // getOutput answers fmi2GetReal for ANY value reference, not just state outputs -- a host
    // reading back what it just set via fmi2SetReal, or a parameter's current value, needs a real
    // answer here too, not the default 0.0.
    const outputSwitchCases = [
        ...stateVariables.map((variable, index) => `            case ${variable.valueReference}: return state_[${index}];`),
        ...parameterVariables.map((variable) => `            case ${variable.valueReference}: return ${storageOf(variable)};`)
    ].join('\n');
    const parameterMembers = [
        ...inputVariables.map((variable) => `    double inputValue_${variable.valueReference} = ${doubleLiteral(variable.start)};`),
        ...parameterVariables.filter((variable) => !variable.storage).map((variable) => `    double parameterValue_${variable.valueReference} = ${doubleLiteral(variable.start)};`),
        ...arrayColumnMembers(model)
    ].join('\n');

    // A captured state keeps whether each reset's condition held (docs/proposals/resetAtEvent.md, Export): a flag, then each list, its length first.
    const resetMemory = { capture: [], restore: [] };
    if (hasResets(model)) {
        resetMemory.capture.push('        snapshot.push_back(resetsEstablished_ ? 1.0 : 0.0);');
        resetMemory.restore.push('        resetsEstablished_ = snapshot[cursor++] != 0.0;');
        model.nodePlans.forEach((plan, nodeIndex) => {
            if (!plan.resets?.length) return;
            const member = resetHeldMember(nodeIndex);
            resetMemory.capture.push(`        snapshot.push_back(static_cast<double>(${member}.size()));`, `        for (const auto value : ${member}) snapshot.push_back(static_cast<double>(value));`);
            resetMemory.restore.push(`        ${member}.resize(static_cast<std::size_t>(snapshot[cursor++]));`, `        for (auto& value : ${member}) value = static_cast<unsigned char>(snapshot[cursor++]);`);
        });
        // The relationships' resets' (stage 3), after the nodes'.
        if (hasRelationshipResets(model)) {
            resetMemory.capture.push('        snapshot.push_back(static_cast<double>(relationshipResetHeld_.size()));', '        for (const auto value : relationshipResetHeld_) snapshot.push_back(static_cast<double>(value));');
            resetMemory.restore.push('        relationshipResetHeld_.resize(static_cast<std::size_t>(snapshot[cursor++]));', '        for (auto& value : relationshipResetHeld_) value = static_cast<unsigned char>(snapshot[cursor++]);');
        }
    }
    const stateCaptureMethods = supportsStateCapture ? [
        '',
        '    bool supportsStateCapture() const override { return true; }',
        '',
        '    std::vector<double> captureState() const override {',
        '        std::vector<double> snapshot = state_;',
        parameterVariables.map((variable) => `        snapshot.push_back(${storageOf(variable)});`).join('\n'),
        programMemoryCapture,
        ...(wholeModelPieces?.memory.capture ?? []),
        ...resetMemory.capture,
        // Beside algebraic states: whether a host set a value since the last step (the next step solves first), and each block's residual
        // where it was kept (instantKeptState).
        ...(model.instant ? ['        snapshot.push_back(instantChanged_ ? 1.0 : 0.0);', '        instantKeptState(snapshot);'] : []),
        '        return snapshot;',
        '    }',
        '',
        '    void restoreState(const std::vector<double>& snapshot) override {',
        // A restored state is a run under way, not a fresh start: a parameter a host sets before its next step is set on it, rather than
        // starting the programs afresh from the initial values (FMI review #2).
        '        started_ = true;',
        ...(model.instant ? ['        instantRestored_ = true;'] : []),
        '        for (std::size_t index = 0; index < state_.size(); ++index) state_[index] = snapshot[index];',
        parameterVariables.map((variable, index) => `        ${storageOf(variable)} = snapshot[state_.size() + ${index}];`).join('\n'),
        inputVariables.map((variable) => `        inputValue_${variable.valueReference} = state_[${stateIndex.get(variable.stateId)}];`).join('\n'),
        programMemoryRestore || wholeModelPieces?.memory.restore.length || resetMemory.restore.length || model.instant ? `        std::size_t cursor = state_.size() + ${parameterVariables.length};` : '',
        programMemoryRestore,
        ...(wholeModelPieces?.memory.restore ?? []),
        ...resetMemory.restore,
        ...(model.instant ? ['        instantChanged_ = snapshot[cursor++] != 0.0;', '        instantReadKeptState(snapshot, cursor);'] : []),
        ...(instantLatched ? ['        instantLatched = established_ ? &latches_ : nullptr;'] : []),
        '    }'
    ].filter(Boolean).join('\n') : '';

    const includes = [
        '#include "konjugate/simulationModel.hpp"',
        '#include <algorithm>',
        '#include <cmath>',
        '#include <cstddef>',
        wholeModel || model.instant ? '#include <functional>' : '',
        programs.length || model.instant ? '#include <cstring>' : '',
        wholeModel || programs.length ? '#include <limits>' : '',
        '#include <memory>',
        '#include <stdexcept>',
        providers.length ? '#include <span>' : '',
        olderNodePrograms || hasResets(model) || model.instant ? '#include <string>' : '',
        providers.length ? '#include <string_view>' : '',
        olderNodePrograms ? '#include <utility>' : '',
        '#include <vector>',
        hasResets(model) ? cppNoinlineDefinition : ''
    ].filter(Boolean).join('\n');

    // Before the first step, a parameter set or the start time given: the programs started and the Updates settled afresh.
    const restartLines = programs.length ? `        if (!started_) {\n            startPrograms();\n            settle();${initialNodeOutputs.length ? '\n            applyInitialNodeOutputs();' : ''}\n        }`
        : initialNodeOutputs.length ? '        if (!started_) {\n            settle();\n            applyInitialNodeOutputs();\n        }' : '        if (!started_) settle();';
    const source = [
        `// Generated by Konjugate's "Export simulation code" feature (FMU) from "${document.metadata?.projectName ?? 'this project'}".`,
        '// See docs/codeExport.md for exactly what an FMU export does and does not reproduce.',
        '',
        includes,
        '',
        providers.some((provider) => !provider.program) ? `${cppSdkNamespace}\n` : '',
        ...(olderNodePrograms ? [`${cppSdkNodeNamespace}\n`] : []),
        // The program SDK (version 2) as it is, and the instance the engine keeps, for the programs in the current format.
        programs.length ? `${programSdkCpp.replace(/^#pragma once\n/m, '')}\n\n${programRuntimeCpp}` : '',
        providerBlocks.join('\n'),
        wholeModel ? wholeModelPieces.headers : '',
        ...(model.instant ? [instantHeaders] : []),
        // A ring of Updates solved at once (numerics.settleRings "solve"): its Newton solve, on the Newton block's linear algebra.
        ...(hasUpdateRings(model) ? [
            ...(model.instant ? [] : [stiff ? '' : `${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n`, `${instantSolveCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n`]),
            `${cppUpdateRingSolver}\n`
        ] : []),
        ...(hasResets(model) ? [`${resetsCpp.replace(/^#pragma once\n/m, '')}\n`] : []),
        'namespace {',
        '',
        cppScheduleLines(model),
        'class GeneratedModel final : public konjugate::sdk::v1::SimulationModel {',
        'public:',
        '    GeneratedModel() {',
        providerInitializers,
        programs.length ? '        startPrograms();' : '',
        '        settle();',
        ...(initialNodeOutputs.length ? ['        applyInitialNodeOutputs();'] : []),
        '    }',
        '',
        '    void setInput(int valueReference, double value) override {',
        '        switch (valueReference) {',
        parameterSwitchCases,
        '            default: break;',
        '        }',
        ...(model.instant ? ['        if (started_) instantChanged_ = true;'] : []),
        restartLines,
        '    }',
        '',
        '    // The run\'s start time, before its first step: the programs started and the Updates settled again at it.',
        '    void startAt(double startTime) override {',
        '        if (started_) return;',
        '        startTime_ = startTime;',
        restartLines,
        '    }',
        '',
        '    double getOutput(int valueReference) const override {',
        '        switch (valueReference) {',
        outputSwitchCases,
        '            default: return 0.0;',
        '        }',
        '    }',
        '',
        '    void doStep(double currentTime, double globalTimeStep) override {',
        // A start the projection could not meet with the values the host left: refused at the first step.
        ...(model.instant?.reduction ? ['        if (!started_ && !startRefusal_.empty()) throw std::runtime_error(startRefusal_);'] : []),
        '        started_ = true;',
        // A value a host set since the last step: the algebraic states found again from it, by the jump's damped search, before the step reads
        // them (settleIfParametersChanged); a state restored: kept again where it is with the residual it was kept with (instantKeepRestored),
        // so the next solve starts as the uninterrupted run's did, and one after a value set since sees it changed.
        // With events located the step does these once it holds the conditions' latches (cppFmuInstantResumeLines).
        ...(model.instant && !wholeModelPieces?.instantResumes ? [
            '        if (instantRestored_) {',
            '            instantRestored_ = false;',
            '            instantKeepRestored(currentTime, state_);',
            '        }',
            '        if (instantChanged_) {',
            '            instantChanged_ = false;',
            ...(model.instant.reduction ? ['            instantProject(currentTime, state_);'] : []),
            '            instantAccept(konjugate::integrators::InstantSolve::jump, currentTime, state_, true);',
            '        }'
        ] : []),
        // Resets (docs/proposals/resetAtEvent.md), as the plain C++ export applies them: those whose conditions changed since the last step's
        // end fire at this step's instant, before its snapshot; each node's at its substeps' ends; and whether each held, at the step's end.
        // Only under Euler, node by node, as the plain C++ export: a whole-model FMU refuses resets, and its step blocks declare the arrays' tables.
        ...(wholeModel ? [] : cppResetDeclarations(model, { held: resetHeldMember, members: true, relationshipHeld: 'relationshipResetHeld_', established: 'resetsEstablished_' }).map((line) => `    ${line}`)),
        ...cppResetBoundaryLines(model, { vector: 'state_', time: 'currentTime', held: resetHeldMember, established: 'resetsEstablished_' }),
        wholeModel && !programs.length ? '' : '        const std::vector<double> snapshot = state_;',
        stepBlocks,
        ...cppResetEndLines(model, { vector: 'state_', time: '(currentTime + globalTimeStep)', held: resetHeldMember }),
        // A node's Updates worked out once per step, after every node has stepped (codeExport.mjs); nothing at all in a model without.
        ...(!wholeModel && model.instant ? cppInstantStepEndLines(model, providerInfo, true, model.oncePerStep ? [cppOncePerStepLines(model, { state: 'state_', indent: '    ', time: 'currentTime + globalTimeStep' })] : [],
            { time: '(currentTime + globalTimeStep)', vector: 'state_' })
            : !wholeModel && model.oncePerStep ? [cppOncePerStepLines(model, { state: 'state_', indent: '    ', time: 'currentTime + globalTimeStep' })] : []),
        programStepEnd,
        '    }',
        '',
        `    double globalTimeStep() const override { return ${doubleLiteral(globalTimeStep)}; }`,
        stateCaptureMethods,
        '',
        'private:',
        programStartMethod,
        '    void settle() {',
        `        const double globalTimeStep = ${doubleLiteral(globalTimeStep)};`,
        '        const std::vector<double> snapshot = state_;',
        '        (void)globalTimeStep; (void)snapshot;',
        settleBlocks,
        // A fitted node program's values into its Update states, after the settled ones, as the engine sets them at the start.
        ...[cppFittedStartLines(model, { state: 'state_', indent: '        ', time: 'startTime_' })].filter(Boolean),
        // The algebraic and found states at the start, found afresh from their initial values and kept.
        ...(model.instant ? [
            '        for (auto& kept : instantKept) kept = konjugate::integrators::InstantKept{};',
            ...(instantLatched ? ['        instantLatched = nullptr;'] : []),
            ...unknownStarts,
            ...(model.instant.reduction ? cppFmuStartProjectionLines(model, { hostSet: new Set(inputVariables.map((variable) => stateIndex.get(variable.stateId))), accept: 'instantAccept(konjugate::integrators::InstantSolve::start, startTime_, state_, true);', doubleLiteral })
                : ['        instantAccept(konjugate::integrators::InstantSolve::start, startTime_, state_, true);'])
        ] : []),
        '    }',
        '',
        ...(initialNodeOutputs.length ? ['    void applyInitialNodeOutputs() {', ...initialNodeOutputs, '    }', ''] : []),
        ...(wholeModel && !stiff ? wholeModelPieces.members : []),
        ...(stiff ? [
            ...wholeModelPieces.members,
            '    // Every input a host may set, for BDF to tell whether one changed between steps.',
            `    std::vector<double> currentInputs() const { return { ${[...inputVariables.map((variable) => `inputValue_${variable.valueReference}`), ...parameterVariables.map(storageOf)].join(', ')} }; }`
        ] : []),
        ...instantMembers,
        ...derivedMembers,
        ...(instantLatched ? [
            '    // The conditions\' latches the parts with conditions read once events are located (the last step\'s), none before the first step.',
            '    const std::vector<double>* instantLatched = nullptr;'
        ] : []),
        ...(model.instant ? [
            '    // A value a host set since the last step, and a state restored, before the next step.',
            '    bool instantChanged_ = false;',
            '    bool instantRestored_ = false;'
        ] : []),
        '    bool started_ = false;',
        '    double startTime_ = 0.0;',
        ...(model.instant?.reduction ? ['    std::string startRefusal_;'] : []),
        ...(hasResets(model) ? [
            '    // Whether each reset\'s condition held at the last step\'s end, and whether the conditions have been read once.',
            ...model.nodePlans.flatMap((plan, nodeIndex) => (plan.resets?.length ? [`    std::vector<unsigned char> ${resetHeldMember(nodeIndex)};`] : [])),
            ...(hasRelationshipResets(model) ? ['    std::vector<unsigned char> relationshipResetHeld_;'] : []),
            '    bool resetsEstablished_ = false;'
        ] : []),
        `    std::vector<double> state_ = { ${stateVariables.map((variable) => doubleLiteral(variable.start)).join(', ')} };`,
        programs.length ? `    const std::vector<double> initialState_ = { ${stateVariables.map((variable) => doubleLiteral(variable.start)).join(', ')} };` : '',
        parameterMembers,
        providerMembers,
        '};',
        '',
        '} // namespace',
        '',
        'std::unique_ptr<konjugate::sdk::v1::SimulationModel> konjugate::sdk::v1::createSimulationModel() {',
        '    return std::make_unique<GeneratedModel>();',
        '}',
        ''
    ].join('\n');

    return { source: withAsInterpretedDefinition(source, includes, rounding), stateVariables, parameterVariables, supportsStateCapture, globalTimeStep, outputCount };
}
