/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Generates the C++ model source for a Model Exchange FMU export (docs/proposals/modelExchange.md, Export, stages 5 and 6): a class
// implementing konjugate/modelExchangeModel.hpp's ModelExchangeModel contract, compiled and linked against
// engine/src/fmi2ModelExchangeGlue.cpp (FMI 2.0) or engine/src/fmi3ModelExchangeGlue.cpp (FMI 3.0, the same source with its identity
// constants appended by src/fmiExport.mjs). The Co-Simulation export (src/fmiCodeGen.mjs) is untouched: this file reuses its variables
// and value references and the whole-model pieces code export already writes (src/codeExport.mjs), so the derivatives are the engine's
// right-hand side, written as the engine evaluates a stage:
//
//   - the continuous states are the model's integrated Rate states, in its state order, each with its derivative variable and, from the
//     Jacobian's structure, the states and inputs its derivative depends on;
//   - the derivatives are the stage evaluation of every node (cppStageLambdas), reading every Update as the last global step left it;
//   - the event indicators are the model's switching functions g = a - b (latchConditions: its conditions' comparisons, its resets'
//     comparisons and crossings); the equations read the conditions latched, and every latch is read again at an event, as the engine reads
//     them;
//   - resets are event updates: at an event the conditions that changed flip, then the resets that fire apply in resetAtEvent's rounds
//     (cppWholeResetLines), and the host is told the continuous states changed;
//   - Updates are time events on the global step: at t_n + H the Updates are set and the programs' clocks tick, as at the end of the
//     engine's global step, then the conditions are read at the next step's instant and the resets an Update made true fire; a
//     schedule's corners are time events too;
//   - programs in the current format are evaluated at every stage (pure evaluation) and their clocks tick at the global steps; a program
//     whose memory advances after every accepted step is refused by name, as programs in the older format, Python programs and FMU nodes
//     are;
//   - directional derivatives come from the exact Jacobian (cppExactJacobianTerms), with the derivatives by the inputs differentiated from
//     the same equations, and are declared only when every column is exact;
//   - the FMU state holds the states, parameters, Updates, latches, resets' held flags, programs' memory and the time (no solver memory,
//     which is the host's).

import { resetArrayLoopNames } from './arrayLoops.mjs';
import { patternArraySetupLines } from './arrayLoops.mjs';
import {
    buildModel, collectProviders, compileExpressionNode, cppExactJacobianTerms, cppFittedStartLines, cppNoinlineDefinition, cppOperators,
    cppProgramInstantLines, cppProgramStartLines, cppScheduleLines, cppStageLambdas, cppSwitchingLines, cppWholeModelUpdateLines,
    cppWholeResetLines, doubleLiteral, emitExpression, exactJacobianOf, hasResets, hasWholeCrossings, hasWholeResets, integratedFlags,
    jacobianLayoutOf, latchConditions, programEntries, programRuntimeCpp, refuseFmuNodes, shareProgramInstances, stageReadsOf, switchingCount,
    symbolTexts, updateStateIndexes, withAsInterpretedDefinition, pythonStringContents, cppInstantJumpLines, instantProgramEmitter, cppRuntimePowerOperators, hasUpdateRings
} from './codeExport.mjs';
import { cppChainSolveLines, cppFmuStartProjectionLines, cppHiddenLines, cppHiddenProjection, cppInstantBlockView, cppInstantLines, cppUpdateRingSolver, instantSettingsOf, instantSymbolTexts } from './constraintExport.mjs';
import { toleranceOf } from './integrationMethods.mjs';
import {
    allSymbolOwners, arrayColumnMembers, assignInterfaceValueReferences, assignValueReferences, cppSettleBlocks, linkedSharedParameters,
    rewriteInterfaceParameterSymbols, rewriteParameterSymbols, storageOf
} from './fmiCodeGen.mjs';
import { differentiateNode } from './expressionDerivative.mjs';
import { eventsCpp, instantSolveCpp, linearSolveCpp, resetsCpp, stepScratchCpp } from './integratorSources.mjs';
import { LocalizedError } from './i18n.mjs';
import { fittedForExport } from './fittedLowering.mjs';
import { programSdkCpp } from './programSdkSources.mjs';
import { programSourceVersion } from './providerTemplate.mjs';

// The rejection a stage throws for states a program refuses or a value that is not finite: the glue answers fmi2Discard / fmi3Discard.
const rejection = 'konjugate::sdk::v1::EvaluationRefused';

// Lines of C++, indented by `by` spaces more.
const indented = (lines, by) => lines.flatMap((line) => String(line).split('\n')).map((line) => (line ? `${' '.repeat(by)}${line}` : line));

// The number of each program's memory and flags, written into the FMU state and read back word by word (as the Co-Simulation export's).
function programMemoryLines(providers, providerInfo) {
    const eachInstance = (provider, lines) => {
        const info = providerInfo.get(provider);
        if (!provider.patternLoop) return lines(info.instanceVariable);
        return [`for (auto& instance : ${info.instanceVariable}) {`, ...lines('instance').map((line) => `    ${line}`), '}'];
    };
    const programs = providers.filter((provider) => provider.program);
    return {
        capture: programs.flatMap((provider) => eachInstance(provider, (instance) => [
            `snapshot.push_back(${instance}.advanced ? 1.0 : 0.0);`,
            `for (std::size_t at = 0; at < ${instance}.memory.size(); at += 8) {`,
            '    double word = 0;',
            `    std::memcpy(&word, ${instance}.memory.data() + at, 8);`,
            '    snapshot.push_back(word);',
            '}'
        ])),
        restore: programs.flatMap((provider) => eachInstance(provider, (instance) => [
            `${instance}.advanced = snapshot.at(cursor++) != 0.0;`,
            `for (std::size_t at = 0; at < ${instance}.memory.size(); at += 8) { const double word = snapshot.at(cursor++); std::memcpy(${instance}.memory.data() + at, &word, 8); }`
        ]))
    };
}

// A list member written into the FMU state (its length, then each value) and read back.
const listMemory = (member, type = 'double') => ({
    capture: [`snapshot.push_back(static_cast<double>(${member}.size()));`, `for (const auto value : ${member}) snapshot.push_back(static_cast<double>(value));`],
    restore: [`${member}.resize(static_cast<std::size_t>(snapshot.at(cursor++)));`, `for (auto& value : ${member}) value = static_cast<${type}>(snapshot.at(cursor++));`]
});

// The inputs a host sets continuously: live parameters (causality input) and, with ports, the in ports (states held at the host's value).
// The model's identity in its FMU states: 48 bits of an FNV-1a hash of its source, a whole number a double holds exactly.
function stateIdentityOf(source) {
    let hash = 0xcbf29ce484222325n;
    for (const byte of new TextEncoder().encode(source)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
    return `${hash >> 16n}.0`;
}

function knownInputs(stateVariables, parameterVariables) {
    const inputs = [];
    stateVariables.forEach((variable, index) => {
        if (variable.causality === 'input') inputs.push({ variable, globalIndex: index });
    });
    for (const variable of parameterVariables) {
        if (variable.causality === 'input') inputs.push({ variable, text: storageOf(variable) });
    }
    return inputs;
}

// Which input a symbol reads, by its place among the inputs, or -1.
function inputOfSymbol(symbol, inputs) {
    if (!symbol) return -1;
    if (symbol.parameter) {
        if (symbol.schedule !== undefined) return -1;
        return inputs.findIndex((input) => input.text !== undefined && input.text === symbol.text);
    }
    if (symbol.globalIndex !== undefined) return inputs.findIndex((input) => input.globalIndex === symbol.globalIndex);
    return -1;
}

// The derivatives of each integrated state's equations by the inputs (live parameters and in ports), differentiated as the exact
// Jacobian's columns are (src/expressionDerivative.mjs), and whether every one is exact: a program or an array's term reading an input
// leaves it to no derivative, so the FMU then declares none. Each term { plan, contribution, expression, negate, row, input }.
function inputJacobianOf(model, layout, inputs) {
    const terms = [];
    let exact = true;
    const reads = (symbols) => [...(symbols ?? new Map()).values()].some((symbol) => inputOfSymbol(symbol, inputs) >= 0);
    for (const plan of model.nodePlans) {
        if (plan.nodeProvider?.program && reads(plan.nodeProvider.symbols)) exact = false;
        for (const contribution of plan.contributions) {
            const row = layout.position[model.stateRecord.get(plan.node.states[contribution.outputLocalIndex].id).globalIndex];
            if (!(row >= 0)) continue;
            if (contribution.patternLoop) {
                if (reads(contribution.patternLoop.symbols)) exact = false;
                continue;
            }
            if (contribution.implementation) {
                if (reads(contribution.symbols)) exact = false;
                continue;
            }
            const compiled = compileExpressionNode(contribution.mathJson);
            for (const [key, symbol] of contribution.symbols) {
                const input = inputOfSymbol(symbol, inputs);
                if (input < 0) continue;
                const expression = differentiateNode(compiled, key);
                if (expression) terms.push({ plan, contribution, expression, negate: contribution.negate, row, input });
            }
        }
    }
    return { terms, exact };
}

// Per continuous state, the states and inputs its derivative depends on (by their place among the model's states, and among the inputs),
// from the Jacobian's structure (stageReadsOf) and the parameters its equations read; null where an array's term or a program in the
// older format makes it unknown (the description then names none, which means every one).
function derivativeDependencies(model, stageReads, integrated, stateVariables, inputs) {
    const dependencies = new Map();
    // Beside algebraic states, the inputs each one is found from: those its block's parts read, and those of the blocks before it whose
    // unknowns they read (a parameter input read only through an algebraic state is a dependency of the derivative reading that state).
    const instantInputs = new Map();
    if (model.instant) {
        const instant = new Set(model.instant.unknowns);
        for (const block of model.instant.blocks) {
            const found = new Set();
            for (const part of block.rowParts.flat()) {
                for (const symbols of [part.symbols, part.latched?.symbols]) {
                    for (const symbol of symbols?.values() ?? []) {
                        const input = inputOfSymbol(symbol, inputs);
                        if (input >= 0) found.add(input);
                        if (symbol?.globalIndex !== undefined && instant.has(symbol.globalIndex)) for (const earlier of instantInputs.get(symbol.globalIndex) ?? []) found.add(earlier);
                    }
                }
            }
            for (const unknown of block.unknowns) instantInputs.set(unknown, found);
        }
    }
    const addReads = (entry, symbols) => {
        for (const symbol of symbols.values()) {
            const input = inputOfSymbol(symbol, inputs);
            if (input >= 0) entry.inputs.add(input);
            if (symbol?.globalIndex !== undefined) for (const through of instantInputs.get(symbol.globalIndex) ?? []) entry.inputs.add(through);
        }
    };
    for (const plan of model.nodePlans) {
        for (const contribution of plan.contributions) {
            const global = model.stateRecord.get(plan.node.states[contribution.outputLocalIndex].id).globalIndex;
            if (!integrated[global]) continue;
            if (!dependencies.has(global)) dependencies.set(global, { states: new Set(), inputs: new Set(), unknown: false });
            const entry = dependencies.get(global);
            if (contribution.patternLoop) {
                entry.unknown = true;
                continue;
            }
            addReads(entry, contribution.symbols);
        }
        const task = plan.nodeProvider?.program ? plan.nodeProvider : null;
        for (const output of task?.outputs ?? []) {
            if (output.setsValue || !integrated[output.globalIndex]) continue;
            if (!dependencies.has(output.globalIndex)) dependencies.set(output.globalIndex, { states: new Set(), inputs: new Set(), unknown: false });
            addReads(dependencies.get(output.globalIndex), task.symbols);
        }
    }
    const result = [];
    integrated.forEach((flag, global) => {
        if (!flag) return;
        const entry = dependencies.get(global) ?? { states: new Set(), inputs: new Set(), unknown: false };
        if (entry.unknown) {
            result.push(null);
            return;
        }
        for (const read of stageReads[global] ?? []) {
            if (integrated[read]) entry.states.add(read);
            else {
                const input = inputs.findIndex((candidate) => candidate.globalIndex === read);
                if (input >= 0) entry.inputs.add(input);
            }
        }
        result.push({ states: [...entry.states].sort((a, b) => a - b), inputs: [...entry.inputs].sort((a, b) => a - b) });
    });
    void stateVariables;
    return result;
}

// Generates the Model Exchange model's C++ source and what modelDescription.xml needs: the variables (the Co-Simulation export's states and
// parameters with the same value references; integrated states continuous, every other state discrete), the derivatives and event
// indicators (value references after "time"'s, which FMI 3.0 adds), each derivative's dependencies, whether directional derivatives are
// provided, and the global step. `document` must already be flattened, as for generateFmiModel.
export function generateFmiModelExchangeModel(sourceDocument, { fmuInterface = null, rounding = 'engine' } = {}) {
    const { document } = fittedForExport(sourceDocument, 'cpp');
    refuseFmuNodes(document);
    resetArrayLoopNames();
    if (fmuInterface?.problems?.length) throw new LocalizedError('fmiExport.interfaceProblems', { problems: fmuInterface.problems.join(' ') });
    const linkedSharedParameter = linkedSharedParameters(document);
    const runConfiguration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
    const globalTimeStep = runConfiguration?.globalTimeStep ?? 0.01;
    // The host integrates the whole model: built as for a whole-model method, with the resets carried.
    const model = buildModel(document, { wholeModel: true, fmu: true, modelExchange: true });
    // A program in the older format is stepped on its own, which a host's stages cannot do: refused by name, with the way out.
    const olderNode = model.nodePlans.find((plan) => plan.nodeProvider?.implementation.kind === 'cpp' && programSourceVersion('cpp', plan.nodeProvider.implementation.source) !== 2);
    if (olderNode) throw new LocalizedError('fmiExport.modelExchange.olderNodeProgram', { node: olderNode.node.name, nodeId: olderNode.node.id });
    const providers = collectProviders(model, 'cpp', { olderCppNodePrograms: true, fmu: true });
    const olderTerm = providers.find((provider) => !provider.program);
    if (olderTerm) throw new LocalizedError('fmiExport.modelExchange.olderProgram', { entity: olderTerm.entity });
    const programs = programEntries(model);
    for (const { task } of programs) {
        // Memory advanced after every accepted step needs the host's accepted steps, which Model Exchange does not give in a way the
        // model can rely on (decision 7): refused by name. A clock's ticks are global steps, which the FMU's time events give.
        if (task.program.keepsMemory && !task.program.clock) throw new LocalizedError('fmiExport.modelExchange.advancesEachStep', { entity: task.entity });
        if (task.algebraic && task.program.clock) throw new LocalizedError('codeExport.valueAndClock', { entity: task.entity });
    }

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
    void allSymbolOwners;
    const integrated = integratedFlags(model);
    // Integrated states change continuously; every other state (an Update, a state nothing sets) changes only at events.
    // An algebraic or found state is worked out from the continuous states at every instant: continuous too, though no state of the host's.
    const unknownSet = new Set(model.instant?.unknowns ?? []);
    stateVariables = stateVariables.map((variable, index) => ({
        ...variable, variability: variable.causality === 'input' || integrated[index] || unknownSet.has(index) ? 'continuous' : 'discrete'
    }));
    const inputVariables = stateVariables.filter((variable) => variable.causality === 'input');
    const stateIndex = new Map(stateVariables.map((variable, index) => [variable.stateId, index]));
    const continuous = integrated.map((flag, index) => (flag ? index : -1)).filter((index) => index >= 0);
    const firstDerivative = stateVariables.length + parameterVariables.length + 1;
    const derivativeVariables = continuous.map((global, position) => ({
        valueReference: firstDerivative + position, name: `der(${stateVariables[global].name})`, state: stateVariables[global],
        unit: stateVariables[global].unit ? `${stateVariables[global].unit}/s` : ''
    }));

    // Conditions latched, resets and crossings: the event indicators (rewrites the equations to read the latches, so before the stages).
    const functions = latchConditions(model);
    // Algebraic and found states (docs/proposals/algebraicConstraints.md, Model Exchange FMU export): solved inside the model before every
    // derivative, output and Jacobian; what is not written beside them refused by name, as code export refuses it.
    const indicatorCount = switchingCount(functions);
    const located = indicatorCount > 0;
    const resets = hasWholeResets(functions);
    const crossings = hasWholeCrossings(functions);
    const firstIndicator = firstDerivative + continuous.length;
    const indicatorVariables = Array.from({ length: indicatorCount }, (_, index) => ({ valueReference: firstIndicator + index, name: `eventIndicator[${index + 1}]` }));

    const stageReads = stageReadsOf(model);
    const layout = jacobianLayoutOf(model, stageReads);
    const inputs = knownInputs(stateVariables, parameterVariables);
    const exactJacobian = continuous.length ? exactJacobianOf(model, stageReads, undefined) : null;
    const inputJacobian = inputJacobianOf(model, layout, inputs);
    // An input an algebraic state's part reads moves the state with it, a derivative no term gives: then none is declared.
    const instantReadsInput = Boolean(model.instant?.blocks.some((block) => block.allTerms.some((term) => [...term.symbols.values()].some((symbol) => inputOfSymbol(symbol, inputs) >= 0))
        || block.rowParts.flat().some((part) => [...part.symbols.values()].some((symbol) => inputOfSymbol(symbol, inputs) >= 0))));
    // Directional derivatives only where every column is exact (the reduced Jacobian through each block's implicit function theorem).
    // An algebraic or found state is an output: its directional derivatives are its chain's (dz/dx by the implicit function theorem), so every
    // chain must be exact too.
    const instantChainsExact = !model.instant || (exactJacobian?.chains ?? []).every((chain) => chain.exact);
    const providesDirectionalDerivatives = Boolean(exactJacobian && exactJacobian.exactColumn.every(Boolean) && inputJacobian.exact && !instantReadsInput && instantChainsExact);
    const dependencies = derivativeDependencies(model, stageReads, integrated, stateVariables, inputs);

    let providerIndex = 0;
    const providerInfo = new Map();
    const providerBlocks = providers.map((provider) => {
        const namespaceName = `provider${providerIndex}`;
        providerIndex += 1;
        providerInfo.set(provider, { namespaceName, instanceVariable: `${namespaceName}Instance${provider.patternLoop ? 's' : ''}` });
        const source = provider.implementation.source.replace(/^#include\s*<konjugate\/sdk\/v2\/program\.hpp>\s*\n/m, '');
        return `namespace ${namespaceName} {\n${source}\n}\n`;
    });
    shareProgramInstances(model, providerInfo);
    const instantMembers = model.instant ? cppInstantLines(model, instantSettingsOf(model, null, runConfiguration, { errorControlled: false, tolerance: toleranceOf(runConfiguration) }),
        { rejects: true, retryAsJump: true, rejection, emit: (node, texts) => emitExpression(node, texts, cppOperators), doubleLiteral, member: true, programs: instantProgramEmitter(model, providerInfo, 'cpp') }) : [];
    // Index reduction (stage 7): the host integrates the states, so the FMU moves them back onto the hidden constraints only where it may
    // change them, in its event updates: at each global step's end (a time event every global step, as the engine projects after each
    // global step whatever the method), after a jump, and at the start, moving only the states marked starts near (docs/codeExport.md).
    const reduced = Boolean(model.instant?.reduction);
    const hiddenMembers = reduced ? cppHiddenLines(model, { emit: (node, texts) => emitExpression(node, texts, cppRuntimePowerOperators), member: true }) : [];

    // Time events: a global step's end where anything happens there (an Update set, a program's clock or Update value), and a schedule's
    // corners. A model with neither has no time event.
    // The Updates at the global step's end, (n + 1) H, as the engine works out the time it sets them at (stepTimeAfter), not t_n + H.
    const updateLines = cppWholeModelUpdateLines(model, providerInfo).map((block) => block.replaceAll(
        'const double algebraicTime = currentTime + globalTimeStep;', 'const double algebraicTime = startTime_ + static_cast<double>(step_ + 1) * globalTimeStep;'));
    // A clock's ticks counted from the run's start: a start off the clock's grid ticks every period from it.
    const programStepEnd = cppProgramInstantLines(model, providerInfo, '(startTime_ + static_cast<double>(step_ + 1) * globalTimeStep)', false, 'state_',
        '(static_cast<double>(step_ + 1) * globalTimeStep)').filter(Boolean);
    const stepEvents = updateLines.length > 0 || programStepEnd.length > 0 || reduced;
    const scheduleCorners = model.schedules.length > 0;

    const patternSetup = (model.patternArrays ?? []).length ? patternArraySetupLines(model, functions, 'cpp', '        ', {
        needsPairsFn: (arr) => arr.resets.length > 0 || arr.hasTwoEndedSwitching, doubleLiteral, pythonStringContents
    }) : [];
    // Beside algebraic states, with events located: the conditions read from the states with the algebraic states found (the switching
    // lines' switchingValues), their latches the residual's parts with conditions read (instantLatched: the conditions read here while act
    // runs, the latches kept between calls otherwise; none before the run's start has read them, as the engine's start solve reads none),
    // and the solves after a jump, each kept (instantKeepAt) so the FMU state carries the point the next solve starts from.
    const instantLocated = Boolean(model.instant) && located;
    const instantLatchedMember = instantLocated && model.instant.blocks.some((block) => block.latched);
    const switchingLines = located ? cppSwitchingLines(model, functions).map((line) => (line === '    instantLatched = &switching.latches;'
        ? '    instantLatched = switchingKept_ ? &switching.latches : nullptr;' : line)) : [];
    const instantJumpLines = instantLocated ? cppInstantJumpLines(model).map((line) => line.replaceAll('instantAccept(', 'instantKeepAt(')) : [];
    const resetLines = resets ? cppWholeResetLines(model, functions) : [];
    const stageLambdas = cppStageLambdas(model, providerInfo, rejection);
    const nodeCalls = model.nodePlans.map((_plan, nodeIndex) => `stageNode${nodeIndex}();`);
    const jacobianTerms = providesDirectionalDerivatives ? cppExactJacobianTerms(model, exactJacobian) : null;
    const nonZeros = layout.rowStart.at(-1);

    // The derivatives by the inputs, node by node, each term into its entry (row by input) of inputEntries.
    const inputTermLines = providesDirectionalDerivatives ? inputJacobian.terms.map((term) => {
        const seed = term.plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const value = emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'cpp'), cppOperators);
        return [
            '            {',
            '                [[maybe_unused]] const std::vector<double>& snapshot = state_;',
            `                [[maybe_unused]] double state[${term.plan.node.states.length}] = { ${seed} };`,
            '                [[maybe_unused]] const double nodeTimeStep = globalTimeStep;',
            `                const double value = ${value};`,
            `                inputEntries[${term.row * inputs.length + term.input}] += ${term.negate ? '-value' : 'value'};`,
            '            }'
        ].join('\n');
    }) : [];

    // What the FMU keeps of its conditions between calls: their latches (the Switching object is made afresh at each call, every condition
    // armed). The host locates where an indicator changes sign, so each latch is read again at every event and agrees with its indicator's
    // sign after it: the engine's arming (a condition located again only once clear of zero) is its own event location's, which the host
    // replaces.
    // Before the run's start has read them (Initialization Mode), the conditions are read as they hold, for the derivatives and indicators.
    const switchingMemoryRestore = located ? [
        '        if (switchingKept_) {',
        '            switching.latches = latches_;',
        '            switching.established = true;',
        '            switching.lastFlipped = lastFlipped_;',
        '            switching.lastFired = lastFired_;',
        '        } else if (what != Act::start) {',
        '            switching.relatch(time_, state_);',
        '        }'
    ] : [];
    const switchingMemorySave = located ? [
        '        latches_ = switching.latches;',
        '        lastFlipped_ = switching.lastFlipped;',
        '        lastFired_ = switching.lastFired;',
        '        switchingKept_ = switching.established;'
    ] : [];
    const resetMemoryRestore = resets ? [
        '        if (resetsKept_) resets.held = resetHeld_;',
        ...(crossings ? ['        if (resetsKept_) crossingZero = crossingZero_;'] : [])
    ] : [];
    const resetMemorySave = resets ? [
        '        resetHeld_ = resets.held;',
        ...(crossings ? ['        crossingZero_ = crossingZero;'] : []),
        '        resetsKept_ = true;'
    ] : [];

    // A state event at the current time: every condition read as it holds now, those that changed recorded as the engine records the
    // conditions an event flipped (for the crossings), then the resets that fire at the instant apply in rounds. A change made by a jump (an
    // input a host set in Event Mode, a held schedule's corner) is no crossing, as the engine reads a jump: then the conditions are read
    // without recording, and the resets apply as at a global step's instant.
    const flipLines = located ? [
        ...(instantLocated ? ['            bool landed = false;'] : []),
        '            if (jumped) {',
        '                switching.relatch(time_, state_);',
        '            } else {',
        '                const std::vector<double> before = switching.latches;',
        // Beside algebraic states a condition's reading moves with the point its solve starts from (the indicators the host located
        // were read from the point kept at the last accepted step): the conditions take the sides the host's indicators gave at this
        // time and these states (else the last read at this time), as the engine's event location flips the conditions it found
        // changing, whatever a solve from elsewhere reads.
        ...(instantLocated ? [
            '                if (const double* read = indicatorsReadNow()) {',
            '                    for (std::size_t index = 0; index < before.size(); ++index) {',
            '                        const auto comparison = switching.comparisons[index];',
            '                        const bool strict = comparison == konjugate::integrators::switchingLess || comparison == konjugate::integrators::switchingGreater;',
            '                        switching.latches[index] = (strict ? read[index] > 0.0 : read[index] <= 0.0) ? 1.0 : 0.0;',
            '                    }',
            '                } else {',
            '                    switching.relatch(time_, state_);',
            '                }'
        ] : ['                switching.relatch(time_, state_);']),
        '                std::vector<std::size_t> flipped;',
        '                for (std::size_t index = 0; index < before.size(); ++index) if (before[index] != switching.latches[index]) flipped.push_back(index);',
        // Those that flipped kept as the event left them until clear of zero (by the size their indicators have had), so the solves
        // after it do not read them back (the engine's arming).
        ...(instantLocated ? [
            '                landed = !flipped.empty();',
            '                for (const std::size_t index : flipped) {',
            '                    switching.armed[index] = 0;',
            '                    switching.scales[index] = indicatorScales_[index];',
            '                    indicatorHeld_[index] = 1;',
            '                }'
        ] : []),
        '                if (!switching.resetArming.empty() && !flipped.empty()) {',
        '                    switching.lastFlipped = flipped;',
        '                    switching.lastFired = time_;',
        '                }',
        '            }'
    ] : [];

    const actBody = [
        '    // Every call\'s work: the model\'s stage evaluation, its switching functions, its Jacobian, its start and its events, written as code',
        '    // export writes a whole-model method\'s global step (src/codeExport.mjs), the conditions\' and resets\' memory kept in members.',
        '    void act(Act what, double* out) {',
        '        auto& globalState = state_;',
        `        const double globalTimeStep = ${doubleLiteral(globalTimeStep)};`,
        '        constexpr std::size_t stepsPerGlobalStep = 1;',
        '        const std::vector<double>* stageStates = nullptr;',
        '        std::vector<double>* stageRates = nullptr;',
        '        [[maybe_unused]] std::size_t stageStep = 0;',
        '        [[maybe_unused]] std::size_t stageIndex = 0;',
        '        double stepTime = time_;',
        '        (void)globalState; (void)globalTimeStep; (void)stepsPerGlobalStep; (void)stageStates; (void)stageRates; (void)stepTime;',
        ...patternSetup,
        ...indented(switchingLines, 4),
        // The latches the residual reads, the kept ones again once this call's conditions are gone, however it returns.
        ...(instantLatchedMember ? ['        struct InstantLatchedBack { GeneratedModel& model; ~InstantLatchedBack() { model.instantLatched = model.switchingKept_ ? &model.latches_ : nullptr; } } instantLatchedBack{*this};'] : []),
        ...switchingMemoryRestore,
        ...indented([stageLambdas], 4),
        ...indented(instantJumpLines, 4),
        ...(model.instant ? ['        std::vector<double> instantStage;'] : []),
        '        const auto evaluateStage = [&](double time, const std::vector<double>& states, std::vector<double>& rates) {',
        '            stepTime = time;',
        // The algebraic states found at the point, in a copy of its states, from the point kept last (the engine's withStageValues).
        ...(model.instant ? ['            instantStage = states;', '            instantSolveAll(konjugate::integrators::InstantSolve::stage, time, instantStage);', '            stageStates = &instantStage;']
            : ['            stageStates = &states;']),
        '            stageRates = &rates;',
        ...nodeCalls.map((call) => `            ${call}`),
        '        };',
        '        if (what == Act::rates) {',
        `            std::vector<double> rates(${stateVariables.length}, 0.0);`,
        '            evaluateStage(time_, state_, rates);',
        ...continuous.map((global, position) => `            out[${position}] = rates[${global}];`),
        '            return;',
        '        }',
        ...indented(resetLines, 4),
        ...resetMemoryRestore,
        '        if (what == Act::indicators) {',
        ...(located ? [
            `            std::vector<double> values(${indicatorCount}, 0.0);`,
            '            evaluateSwitching(time_, state_, values);',
            // FMI's domains are z > 0 and z <= 0 (FMI 2.0 section 3.1, FMI 3.0 section 3.1): each indicator's sign is chosen so its
            // condition holds on exactly one of them (z > 0 for a strict comparison, z <= 0 for the others). A function exactly at zero is
            // put the least normal number below zero, the side its condition is on there (a strict comparison does not hold at zero, a
            // non-strict one does), never zero itself: a host's root finder (CVODE) takes no change from a zero it restarts at, so a ball
            // stopped by its host exactly on the floor (h < 0 not yet holding) still bounces once h goes below it, and an input set to
            // exactly 1 makes q >= 1 an event.
            `            for (std::size_t index = 0; index < ${indicatorCount}; ++index) {`,
            '                const auto comparison = switching.comparisons[index];',
            '                const bool negated = comparison == konjugate::integrators::switchingLess || comparison == konjugate::integrators::switchingGreaterEqual;',
            `                ${instantLocated ? '' : 'const '}double z = negated ? -values[index] : values[index];`,
            // Beside algebraic states, a condition an event flipped reported on the side it took until its indicator is clear of zero
            // (by the size it has had): the solve after the event moves its reading by the solve's own error, which a host would take
            // for another crossing (the engine's arming, which keeps a flipped condition until it has moved away).
            ...(instantLocated ? [
                '                if (indicatorHeld_[index]) {',
                '                    if (std::abs(z) > 1e-10 * indicatorScales_[index]) {',
                '                        indicatorHeld_[index] = 0;',
                '                    } else {',
                '                        const bool strict = comparison == konjugate::integrators::switchingLess || comparison == konjugate::integrators::switchingGreater;',
                '                        z = strict == (switching.latches[index] != 0.0) ? std::max(std::abs(z), std::numeric_limits<double>::min()) : -std::abs(z);',
                '                    }',
                '                }'
            ] : []),
            '                out[index] = z != 0.0 ? z : -std::numeric_limits<double>::min();',
            '            }',
            // Beside algebraic states, the indicators as the host read them here, and the size each has had.
            ...(instantLocated ? [
                '            if (!(indicatorTime_ == time_)) {',
                '                indicatorTime_ = time_;',
                '                indicatorReads_.clear();',
                '            }',
                `            if (indicatorReads_.size() >= ${16 * (continuous.length + indicatorCount)}) indicatorReads_.erase(indicatorReads_.begin(), indicatorReads_.begin() + ${continuous.length + indicatorCount});`,
                ...continuous.map((state) => `            indicatorReads_.push_back(state_[${state}]);`),
                `            indicatorReads_.insert(indicatorReads_.end(), out, out + ${indicatorCount});`,
                `            for (std::size_t index = 0; index < ${indicatorCount}; ++index) indicatorScales_[index] = std::max(indicatorScales_[index], std::abs(out[index]));`
            ] : [])
        ] : []),
        '            return;',
        '        }',
        ...(jacobianTerms ? [
            '        if (what == Act::jacobian) {',
            `            std::vector<double> entries(${nonZeros}, 0.0);`,
            `            std::vector<double> inputEntries(${continuous.length * inputs.length}, 0.0);`,
            '            std::vector<double>* jacobianEntries = &entries;',
            '            std::vector<double>* jacobianTime = nullptr;',
            '            (void)jacobianTime;',
            ...(model.instant ? [
                '            std::vector<double> instantJacobian = state_;',
                '            instantSolveAll(konjugate::integrators::InstantSolve::stage, time_, instantJacobian);',
                '            stageStates = &instantJacobian;',
                ...(exactJacobian.chains?.length ? [
                    `            std::vector<std::vector<double>> jacobianChains = { ${exactJacobian.chains.map((chain) => `std::vector<double>(${chain.exact ? chain.columns.length : 0}, 0.0)`).join(', ')} };`,
                    '            std::vector<double> jacobianChainTime;',
                    '            {',
                    '                [[maybe_unused]] const std::vector<double>& values = instantJacobian;',
                    ...cppChainSolveLines(model, exactJacobian, { emit: (node, texts) => emitExpression(node, texts, cppOperators), indent: '                ', time: 'time_' }),
                    '            }'
                ] : [])
            ] : ['            stageStates = &state_;']),
            ...indented(jacobianTerms.lambdas, 8),
            ...jacobianTerms.calls.map((call) => `    ${call}`),
            ...inputTermLines,
            ...(model.instant && exactJacobian.chains?.length ? [
                // Each algebraic or found state's derivatives by the continuous states, for its directional derivatives as an output.
                `            instantSensitivity_.assign(${model.instant.unknowns.length * continuous.length}, 0.0);`,
                ...model.instant.unknowns.flatMap((state, at) => {
                    const chain = exactJacobian.chainOfState.get(state);
                    return chain === undefined ? [] : exactJacobian.chains[chain].columns.map((column, k) => `            instantSensitivity_[${at * continuous.length + column}] = jacobianChains[${chain}][${k}];`);
                })
            ] : []),
            '            jacobian_ = std::move(entries);',
            '            inputJacobian_ = std::move(inputEntries);',
            '            return;',
            '        }'
        ] : []),
        '        bool changed = false;',
        '        if (what == Act::start) {',
        '            // The run\'s start: every condition read without firing, as the engine reads them at a run\'s first global step.',
        // Beside algebraic states the values read as the start solve left them, as the engine's first reading does.
        instantLocated ? '            switchingReadsAsGiven = true;' : '',
        located ? '            switching.beginGlobalStep(time_, state_);' : '',
        instantLocated ? '            switchingReadsAsGiven = false;' : '',
        ...(resets ? [
            '            resetsThisGlobalStep = 0;',
            '            resets.establish(time_, state_);',
            ...(crossings ? ['            resyncCrossings(time_, state_);'] : [])
        ] : []),
        '        } else {',
        ...(reduced ? ['            const std::vector<double> beforeProjection = state_;'] : []),
        '            // The state event at this instant first, as the engine applies an event\'s resets within the step, before its Updates.',
        located ? '            const bool jumped = jumped_ || heldCornerAt(time_);' : '',
        ...flipLines,
        // Beside algebraic states, the event's solve (the engine's findAlgebraicStatesAtEvent where a condition flipped, its jump's solve
        // after a jump), then each round of resets solved again after it (the resets' apply).
        ...(instantLocated ? [
            '            if (jumped) resolveConstraintsAfterJump(time_, state_);',
            '            else if (landed) findAlgebraicStatesAtEvent(time_, state_);'
        ] : reduced ? [
            // After a jump (an input set in Event Mode), onto the hidden constraints first and the algebraic states found there (the
            // engine's resolveConstraintsAfterJump).
            '            if (jumped_ || heldCornerAt(time_)) {',
            '                instantProject(time_, state_);',
            '                instantKeepAt(konjugate::integrators::InstantSolve::jump, time_, state_, true);',
            '            }'
        ] : model.instant ? [
            // An input or parameter a host set in Event Mode: the algebraic states found again by the jump's damped search from where they
            // were, and kept there (the engine's settleIfParametersChanged), so the next solves start on the branch the run was on.
            '            if (jumped_) instantKeepAt(konjugate::integrators::InstantSolve::jump, time_, state_, true);'
        ] : []),
        resets ? `            if (applyWholeResets(time_, state_${crossings ? ', !jumped' : ''})) changed = true;` : '',
        // Read once: a host asking for the update again at this instant finds no crossing left to fire.
        located ? '            switching.lastFlipped.clear();' : '',
        located ? '            switching.lastFired = std::numeric_limits<double>::quiet_NaN();' : '',
        ...(stepEvents ? [
            '            // The global steps due by now: each one\'s Updates set and its programs\' clocks ticked, as at the end of the engine\'s',
            '            // global step; then the next step\'s instant, its conditions read and the resets an Update made true fired.',
            '            while (time_ >= nextStepTime() - rounding(time_)) {',
            '                const double currentTime = startTime_ + static_cast<double>(step_) * globalTimeStep;',
            '                {',
            ...(reduced ? ['                    instantProject(startTime_ + static_cast<double>(step_ + 1) * globalTimeStep, state_);'] : []),
            ...(model.instant ? ['                    instantKeepAt(konjugate::integrators::InstantSolve::stage, startTime_ + static_cast<double>(step_ + 1) * globalTimeStep, state_, true);'] : []),
            '                    [[maybe_unused]] const std::vector<double> snapshot = state_;',
            ...indented(updateLines, 8),
            ...(programStepEnd.length ? [
                '                    {',
                '                        stepTime = startTime_ + static_cast<double>(step_ + 1) * globalTimeStep;',
                '                        std::vector<double> read = state_;',
                ...updateStateIndexes(model).map((index) => `                        read[${index}] = snapshot[${index}];`),
                ...indented(programStepEnd, 8),
                '                    }'
            ] : []),
            // Found again from what the Updates set; with parts whose conditions are latched, as after a jump (the engine's restage,
            // resolveConstraintsAfterJump): a condition an Update turned read again, and each one the values found turn in turn, so the
            // outputs and the point kept are on the branches the conditions now take.
            ...(instantLatchedMember ? ['                    resolveConstraintsAfterJump(startTime_ + static_cast<double>(step_ + 1) * globalTimeStep, state_);']
                : model.instant ? ['                    instantKeepAt(konjugate::integrators::InstantSolve::jump, startTime_ + static_cast<double>(step_ + 1) * globalTimeStep, state_, true);'] : []),
                '                }',
            '                ++step_;',
            '                const double instant = startTime_ + static_cast<double>(step_) * globalTimeStep;',
            '                (void)instant;',
            located ? '                switching.beginGlobalStep(instant, state_);' : '',
            ...(resets ? [
                '                resetsThisGlobalStep = 0;',
                '                if (applyWholeResets(instant, state_)) changed = true;'
            ] : []),
            '            }'
        ] : []),
        // A projection moved the continuous states: the host is told they changed.
        ...(reduced ? [
            `            for (const std::size_t state : { ${continuous.join(', ')} }) {`,
            '                if (std::memcmp(&state_[state], &beforeProjection[state], sizeof(double)) != 0) changed = true;',
            '            }'
        ] : []),
        '        }',
        ...switchingMemorySave,
        ...resetMemorySave,
        '        continuousStatesChanged_ = changed;',
        '    }'
    ].filter((line) => line !== '');

    // The programs started afresh from the initial states, then their clocks' first tick and Update values, as the engine starts a run.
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
        // A program whose memory advances after every step (no clock, which may be a constant of zero) cannot be kept: said by name.
        ...programs.map(({ task, array }) => {
            const instance = providerInfo.get(task).instanceVariable;
            const check = array ? `std::any_of(${instance}.begin(), ${instance}.end(), [](const ProgramInstance& instance) { return instance.advancesEachStep(); })` : `${instance}.advancesEachStep()`;
            const label = `The program of the ${task.entityLabel}`.replace(/\\/g, '\\\\').replace(/"/g, '\\"'); // i18n-ignore: written into the exported code
            return `        if (${check}) throw std::runtime_error("${label} keeps memory it advances after every step, which a Model Exchange FMU cannot do: give it a clock, or export a Co-Simulation FMU.");`; // i18n-ignore: written into the exported code
        }),
        ...(instantAtStart.length ? ['        {', '            const std::vector<double> read = state_;', ...instantAtStart, '        }'] : []),
        '    }',
        ''
    ].join('\n') : '';

    const parameterSwitchCases = [
        ...inputVariables.map((variable) => `            case ${variable.valueReference}: differs = !(inputValue_${variable.valueReference} == value); inputValue_${variable.valueReference} = value; state_[${stateIndex.get(variable.stateId)}] = value; break;`),
        ...parameterVariables.map((variable) => `            case ${variable.valueReference}: differs = !(${storageOf(variable)} == value); ${storageOf(variable)} = value; break;`)
    ].join('\n');
    const outputSwitchCases = [
        ...stateVariables.map((variable, index) => (unknownSet.has(index)
            ? `            case ${variable.valueReference}: refreshInstant(); return instantValues_[${index}];`
            : `            case ${variable.valueReference}: return state_[${index}];`)),
        ...parameterVariables.map((variable) => `            case ${variable.valueReference}: return ${storageOf(variable)};`)
    ].join('\n');
    const parameterMembers = [
        ...inputVariables.map((variable) => `    double inputValue_${variable.valueReference} = ${doubleLiteral(variable.start)};`),
        ...parameterVariables.filter((variable) => !variable.storage).map((variable) => `    double parameterValue_${variable.valueReference} = ${doubleLiteral(variable.start)};`),
        ...arrayColumnMembers(model)
    ].join('\n');
    const providerMembers = providers.map((provider) => {
        const info = providerInfo.get(provider);
        if (provider.patternLoop) return `    std::vector<ProgramInstance> ${info.instanceVariable} = std::vector<ProgramInstance>(${provider.patternLoop.arrayPlan.activeCount});`;
        return `    ProgramInstance ${info.instanceVariable};`;
    }).join('\n');

    // The FMU state (stage 6): the time and where the run is, the states, the parameters, the programs' memory, the conditions' latches and
    // the resets' held flags, every number a double.
    const memory = programMemoryLines(providers, providerInfo);
    const kept = [
        ...(located ? [
            ['value', 'switchingKept_'], listMemory('latches_'), listMemory('lastFlipped_', 'std::size_t'), ['value', 'lastFired_']
        ] : []),
        ...(resets ? [['value', 'resetsKept_'], listMemory('resetHeld_', 'unsigned char'), ...(crossings ? [listMemory('crossingZero_', 'unsigned char')] : [])] : []),
        // The indicators the host read at the instant last read (indicatorReads_, indicatorTime_), which an event update takes the
        // conditions' new sides from: a state set back, or given to a fresh instance, updates from the reads it was taken with.
        ...(instantLocated ? [listMemory('indicatorScales_'), listMemory('indicatorHeld_', 'unsigned char'), ['value', 'indicatorTime_'], listMemory('indicatorReads_')] : [])
    ];
    const keptCapture = kept.flatMap((entry) => (Array.isArray(entry) ? [`snapshot.push_back(static_cast<double>(${entry[1]}));`] : entry.capture));
    const keptRestore = kept.flatMap((entry) => (Array.isArray(entry)
        ? [entry[1].endsWith('Kept_') ? `${entry[1]} = snapshot.at(cursor++) != 0.0;` : `${entry[1]} = snapshot.at(cursor++);`] : entry.restore));
    const stateCaptureMethods = [
        '    bool supportsStateCapture() const override { return true; }',
        '',
        '    std::vector<double> captureState() const override {',
        // Whether it is in Event Mode and whether a value set there since is a jump the next update solves after, carried too.
        '        std::vector<double> snapshot = { stateMagic, stateVersion, stateIdentity, time_, startTime_, static_cast<double>(step_), started_ ? 1.0 : 0.0, inEventMode_ ? 1.0 : 0.0, jumped_ ? 1.0 : 0.0 };',
        '        snapshot.insert(snapshot.end(), state_.begin(), state_.end());',
        ...parameterVariables.map((variable) => `        snapshot.push_back(${storageOf(variable)});`),
        ...(model.instant ? ['        snapshot.push_back(instantKeptTime_);', '        snapshot.insert(snapshot.end(), instantKeptValues_.begin(), instantKeptValues_.end());'] : []),
        ...indented(memory.capture, 8),
        ...indented(keptCapture, 8),
        // Each block's residual where it was kept (instantKeptState): kept again with it when the state is set back.
        ...(model.instant ? ['        instantKeptState(snapshot);'] : []),
        '        return snapshot;',
        '    }',
        '',
        '    // The header: what wrote the state (this model, by a hash of its source) and the layout\'s version.',
        '    static constexpr double stateMagic = 1263160645.0; // "KJME"',
        '    static constexpr double stateVersion = 2.0;',
        '    static constexpr double stateIdentity = KONJUGATE_STATE_IDENTITY;',
        '',
        '    bool acceptsState(const std::vector<double>& snapshot) const override {',
        '        return snapshot.size() >= 3 && snapshot[0] == stateMagic && snapshot[1] == stateVersion && snapshot[2] == stateIdentity;',
        '    }',
        '',
        '    // Refused whole: another model\'s state, or one not read to its end, leaves the model as it was.',
        '    void restoreState(const std::vector<double>& snapshot) override {',
        '        if (!acceptsState(snapshot)) throw std::runtime_error("The FMU state given is not one this FMU took: it was written by another model, or another version of it.");',
        '        const std::vector<double> before = captureState();',
        '        try {',
        '            readState(snapshot);',
        '        } catch (...) {',
        '            readState(before);',
        '            throw;',
        '        }',
        '    }',
        '',
        '    void readState(const std::vector<double>& snapshot) {',
        '        std::size_t cursor = 3;',
        '        time_ = snapshot.at(cursor++);',
        '        startTime_ = snapshot.at(cursor++);',
        '        step_ = static_cast<std::uint64_t>(snapshot.at(cursor++));',
        '        started_ = snapshot.at(cursor++) != 0.0;',
        '        inEventMode_ = snapshot.at(cursor++) != 0.0;',
        '        jumped_ = snapshot.at(cursor++) != 0.0;',
        '        for (auto& value : state_) value = snapshot.at(cursor++);',
        ...parameterVariables.map((variable) => `        ${storageOf(variable)} = snapshot.at(cursor++);`),
        ...(model.instant ? [
            '        instantKeptTime_ = snapshot.at(cursor++);',
            '        for (auto& value : instantKeptValues_) value = snapshot.at(cursor++);'
        ] : []),
        ...inputVariables.map((variable) => `        inputValue_${variable.valueReference} = state_[${stateIndex.get(variable.stateId)}];`),
        ...indented(memory.restore, 8),
        ...indented(keptRestore, 8),
        // The point the solves were kept at (found at the last accepted step) kept again there, without solving, once the programs' memory
        // and the latches it was found on are back, with the residual it was kept with (instantKeepRestored), not one evaluated at the
        // parameters given back: a parameter set after that point makes the next solve solve, and nothing set lets it start as it did.
        ...(model.instant ? [
            ...(instantLatchedMember ? ['        instantLatched = switchingKept_ ? &latches_ : nullptr;'] : []),
            '        instantReadKeptState(snapshot, cursor);',
            '        if (started_) {',
            '            std::vector<double> values = instantKeptValues_;',
            '            instantKeepRestored(instantKeptTime_, values);',
            '        }',
            '        instantRestoredResiduals_.clear();'
        ] : []),
        '        if (cursor != snapshot.size()) throw std::runtime_error("The FMU state given is not one this FMU took: it holds " + std::to_string(snapshot.size()) + " numbers, not " + std::to_string(cursor) + ".");',
        '        changed();',
        '    }'
    ];

    // Directional derivatives: each continuous state's value reference, each input's, the Jacobian's rows (where each starts, its columns).
    const continuousReferences = continuous.map((global) => stateVariables[global].valueReference);
    const inputReferences = inputs.map((input) => input.variable.valueReference);
    const directionalMethods = providesDirectionalDerivatives ? [
        '    bool providesDirectionalDerivatives() const override { return true; }',
        '',
        '    void directionalDerivative(const unsigned int* unknowns, std::size_t unknownCount, const unsigned int* knowns, std::size_t knownCount, const double* seed, double* sensitivity) override {',
        `        static constexpr std::size_t stateCount = ${continuous.length};`,
        `        static constexpr std::size_t inputCount = ${inputs.length};`,
        `        static constexpr unsigned int stateReferences[] = { ${continuousReferences.join(', ')} };`,
        `        static constexpr unsigned int inputReferences[] = { ${[...inputReferences, 0].join(', ')} };`,
        `        static constexpr std::size_t rowStart[] = { ${layout.rowStart.join(', ')} };`,
        `        static constexpr std::size_t columns[] = { ${[...layout.rows.flat(), 0].join(', ')} };`,
        '        if (!jacobianFresh_) {',
        '            act(Act::jacobian, nullptr);',
        '            jacobianFresh_ = true;',
        '        }',
        '        std::vector<double> stateSeed(stateCount, 0.0);',
        '        std::vector<double> inputSeed(inputCount, 0.0);',
        '        for (std::size_t known = 0; known < knownCount; ++known) {',
        '            const unsigned int reference = knowns[known];',
        '            const auto state = std::find(stateReferences, stateReferences + stateCount, reference);',
        '            if (state != stateReferences + stateCount) { stateSeed[static_cast<std::size_t>(state - stateReferences)] += seed[known]; continue; }',
        '            const auto input = std::find(inputReferences, inputReferences + inputCount, reference);',
        '            if (input != inputReferences + inputCount) { inputSeed[static_cast<std::size_t>(input - inputReferences)] += seed[known]; continue; }',
        '            throw std::runtime_error("Value reference " + std::to_string(reference) + " is neither a continuous state nor an input: it is no known of a directional derivative.");',
        '        }',
        '        for (std::size_t unknown = 0; unknown < unknownCount; ++unknown) {',
        '            const unsigned int reference = unknowns[unknown];',
        `            if (reference >= ${firstDerivative} && reference < ${firstDerivative + continuous.length}) {`,
        `                const std::size_t row = reference - ${firstDerivative};`,
        '                double value = 0.0;',
        '                for (std::size_t entry = rowStart[row]; entry < rowStart[row + 1]; ++entry) value += jacobian_[entry] * stateSeed[columns[entry]];',
        '                for (std::size_t input = 0; input < inputCount; ++input) value += inputJacobian_[row * inputCount + input] * inputSeed[input];',
        '                sensitivity[unknown] = value;',
        '                continue;',
        '            }',
        '            const auto state = std::find(stateReferences, stateReferences + stateCount, reference);',
        '            if (state != stateReferences + stateCount) { sensitivity[unknown] = stateSeed[static_cast<std::size_t>(state - stateReferences)]; continue; }',
        ...(model.instant ? [
            `            static constexpr unsigned int instantReferences[] = { ${model.instant.unknowns.map((global) => stateVariables[global].valueReference).join(', ')} };`,
            `            const auto found = std::find(instantReferences, instantReferences + ${model.instant.unknowns.length}, reference);`,
            `            if (found != instantReferences + ${model.instant.unknowns.length}) {`,
            '                const std::size_t at = static_cast<std::size_t>(found - instantReferences);',
            '                double value = 0.0;',
            '                for (std::size_t column = 0; column < stateCount; ++column) value += instantSensitivity_[at * stateCount + column] * stateSeed[column];',
            '                sensitivity[unknown] = value;',
            '                continue;',
            '            }'
        ] : []),
        `            if (reference < ${stateVariables.length + parameterVariables.length}) { sensitivity[unknown] = 0.0; continue; }`,
        '            throw std::runtime_error("Value reference " + std::to_string(reference) + " is no unknown of a directional derivative.");',
        '        }',
        '    }'
    ] : [];

    const settleBlocks = cppSettleBlocks(model, providerInfo, 'startTime_');
    const includes = [
        '#include "konjugate/modelExchangeModel.hpp"',
        '#include <algorithm>',
        '#include <cmath>',
        '#include <cstddef>',
        '#include <cstdint>',
        '#include <cstring>',
        located ? '#include <functional>' : '',
        '#include <limits>',
        '#include <memory>',
        '#include <stdexcept>',
        providers.length ? '#include <span>' : '',
        '#include <string>',
        providers.length ? '#include <string_view>' : '',
        '#include <vector>',
        resets ? cppNoinlineDefinition : ''
    ].filter(Boolean).join('\n');

    // Before the run's start, a parameter set or the start time given: the programs started and the Updates settled afresh.
    const restartLines = programs.length ? '        if (!started_) {\n            startPrograms();\n            settle();\n        }' : '        if (!started_) settle();';
    const source = [
        `// Generated by Konjugate's "Export simulation code" feature (FMU, Model Exchange) from "${document.metadata?.projectName ?? 'this project'}".`,
        '// See docs/codeExport.md for exactly what a Model Exchange export does and does not reproduce.',
        '',
        includes,
        '',
        programs.length ? `${programSdkCpp.replace(/^#pragma once\n/m, '')}\n\n${programRuntimeCpp}` : '',
        providerBlocks.join('\n'),
        located ? `${stepScratchCpp.replace(/^#pragma once\n/m, '')}\n${eventsCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : '',
        resets ? `${resetsCpp.replace(/^#pragma once\n/m, '')}\n` : '',
        // The Newton block (instantSolve.hpp, on linearSolve.hpp) and the block as it solves it.
        ...(model.instant ? [`${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n`, `${instantSolveCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n`, `${cppInstantBlockView}\n`, ...(model.instant.reduction ? [`${cppHiddenProjection}\n`] : [])] : []),
        // A ring of Updates solved at once (numerics.settleRings "solve"): its Newton solve, on the Newton block's linear algebra.
        ...(hasUpdateRings(model) ? [
            ...(model.instant ? [] : [`${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n`, `${instantSolveCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n`]),
            `${cppUpdateRingSolver}\n`
        ] : []),
        'namespace {',
        '',
        cppScheduleLines(model),
        resets ? '// A whole-model method\'s events with resets (code export\'s), which the generated reset code names: never driven here.\ntemplate <typename Inner, typename Apply> struct ResettingEvents { Inner& inner; Apply apply; };\n' : '',
        'class GeneratedModel final : public konjugate::sdk::v1::ModelExchangeModel {',
        'public:',
        '    GeneratedModel() {',
        programs.length ? '        startPrograms();' : '',
        '        settle();',
        '    }',
        '',
        '    void setInput(int valueReference, double value) override {',
        '        bool differs = false;',
        '        switch (valueReference) {',
        parameterSwitchCases,
        '            default: throw std::runtime_error("There is no parameter or input with value reference " + std::to_string(valueReference) + ".");',
        '        }',
        restartLines,
        '        // Changed in Event Mode, after the start: a jump. A value set again as it was is none, so a crossing at the instant still fires.',
        '        if (started_ && inEventMode_ && differs) jumped_ = true;',
        '        changed();',
        '    }',
        '',
        '    double getOutput(int valueReference) override {',
        '        switch (valueReference) {',
        outputSwitchCases,
        '            default: break;',
        '        }',
        `        if (valueReference >= ${firstDerivative} && valueReference < ${firstDerivative + continuous.length}) {`,
        '            refreshDerivatives();',
        `            return derivatives_[static_cast<std::size_t>(valueReference - ${firstDerivative})];`,
        '        }',
        `        if (valueReference >= ${firstIndicator} && valueReference < ${firstIndicator + indicatorCount}) {`,
        `            std::vector<double> indicators(${Math.max(indicatorCount, 1)}, 0.0);`,
        '            getEventIndicators(indicators.data());',
        `            return indicators[static_cast<std::size_t>(valueReference - ${firstIndicator})];`,
        '        }',
        '        throw std::runtime_error("There is no variable with value reference " + std::to_string(valueReference) + ".");',
        '    }',
        '',
        `    std::size_t continuousStateCount() const override { return ${continuous.length}; }`,
        `    std::size_t eventIndicatorCount() const override { return ${indicatorCount}; }`,
        '',
        '    // The run\'s start time: the programs started and the Updates settled again at it.',
        '    void startAt(double startTime) override {',
        '        startTime_ = startTime;',
        '        time_ = startTime;',
        restartLines,
        '        changed();',
        '    }',
        '',
        '    void exitInitialization() override {',
        // A start the projection could not meet with the values the host left: refused as the run starts.
        ...(reduced ? ['        if (!started_ && !startRefusal_.empty()) throw std::runtime_error(startRefusal_);'] : []),
        '        started_ = true;',
        '        inEventMode_ = true;',
        '        step_ = 0;',
        '        changed();',
        '        act(Act::start, nullptr);',
        '    }',
        '',
        '    void setTime(double time) override {',
        '        time_ = time;',
        '        changed();',
        '    }',
        '    double time() const override { return time_; }',
        '',
        '    void setContinuousStates(const double* states) override {',
        ...continuous.map((global, position) => `        state_[${global}] = states[${position}];`),
        '        changed();',
        '    }',
        '',
        '    bool setContinuousState(int valueReference, double value) override {',
        '        switch (valueReference) {',
        ...continuous.map((global) => `            case ${stateVariables[global].valueReference}: state_[${global}] = value; break;`),
        '            default: return false;',
        '        }',
        '        changed();',
        '        return true;',
        '    }',
        '',
        '    void getContinuousStates(double* states) const override {',
        ...continuous.map((global, position) => `        states[${position}] = state_[${global}];`),
        '    }',
        '',
        `    void getNominals(double* nominals) const override { std::fill(nominals, nominals + ${continuous.length}, 1.0); }`,
        '',
        '    void getDerivatives(double* derivatives) override {',
        '        refreshDerivatives();',
        `        std::copy(derivatives_.begin(), derivatives_.end(), derivatives);`,
        '    }',
        '',
        '    void getEventIndicators(double* indicators) override {',
        located ? '        act(Act::indicators, indicators);' : '        (void)indicators;',
        '    }',
        '',
        '    konjugate::sdk::v1::EventStep eventUpdate() override {',
        '        if (!started_) exitInitialization();',
        '        act(Act::event, nullptr);',
        '        jumped_ = false;',
        '        konjugate::sdk::v1::EventStep step;',
        '        step.continuousStatesChanged = continuousStatesChanged_;',
        '        changed();',
        '        step.nextEventTimeDefined = nextEventTime(step.nextEventTime);',
        '        return step;',
        '    }',
        '',
        ...(model.instant ? [
            '    // Each step the host accepts: the algebraic states found there and kept, which the next solves start from (the engine\'s',
            '    // acceptedStageValues); held in the states, which the FMU state carries.',
            '    // Every accept, and the point it kept (the time and every value), which the FMU state carries.',
            '    void instantKeepAt(konjugate::integrators::InstantSolve kind, double time, std::vector<double>& values, bool solve) {',
            '        instantAccept(kind, time, values, solve);',
            '        instantKeptTime_ = time;',
            '        instantKeptValues_ = values;',
            '    }',
            '    bool needsCompletedIntegratorStep() const override { return true; }',
            '    void completedIntegratorStep() override {',
            '        if (!started_) return;',
            '        std::vector<double> values = state_;',
            '        instantKeepAt(konjugate::integrators::InstantSolve::stage, time_, values, true);',
            `        for (const std::size_t state : { ${model.instant.unknowns.join(', ')} }) state_[state] = values[state];`,
            '        instantFresh_ = false;',
            '    }',
            ''
        ] : []),
        '    void enteredEventMode() override { inEventMode_ = true; }',
        '    void enteredContinuousTimeMode() override { inEventMode_ = false; }',
        '',
        '    bool nextEventTime(double& time) override {',
        '        bool defined = false;',
        ...(stepEvents ? ['        time = nextStepTime();', '        defined = true;'] : []),
        ...(scheduleCorners ? [
            '        // A schedule\'s corners after now (beyond rounding of it), as the engine lands its steps on them.',
            '        for (const auto& schedule : parameterSchedules) {',
            '            for (std::size_t index = 0; index < schedule.count; ++index) {',
            '                const double corner = schedule.times[index];',
            '                if (!(corner > time_ + rounding(time_))) continue;',
            '                if (!defined || corner < time) time = corner;',
            '                defined = true;',
            '                break;',
            '            }',
            '        }'
        ] : []),
        '        return defined;',
        '    }',
        '',
        ...directionalMethods,
        '',
        ...stateCaptureMethods,
        '',
        'private:',
        '    enum class Act { rates, indicators, jacobian, start, event };',
        '',
        '    // What is worked out from the time and states is worked out afresh once they change.',
        '    void changed() {',
        '        derivativesFresh_ = false;',
        '        jacobianFresh_ = false;',
        ...(model.instant ? ['        instantFresh_ = false;'] : []),
        '    }',
        ...(model.instant ? [
            '',
            '    // The algebraic and found states at the current time and states, found from the point kept last.',
            '    void refreshInstant() {',
            '        if (instantFresh_) return;',
            '        if (!started_) settle();',
            '        instantValues_ = state_;',
            '        if (started_) instantSolveAll(konjugate::integrators::InstantSolve::stage, time_, instantValues_);',
            '        instantFresh_ = true;',
            '    }'
        ] : []),
        '',
        '    void refreshDerivatives() {',
        '        if (derivativesFresh_) return;',
        '        if (!started_) settle();',
        `        derivatives_.assign(${continuous.length}, 0.0);`,
        `        ${continuous.length ? 'act(Act::rates, derivatives_.data());' : ''}`,
        '        derivativesFresh_ = true;',
        '    }',
        '',
        '    // The next global step\'s end, t_n + H, where its Updates are set, worked out as (n + 1) H, the double nearest it for a host',
        '    // counting its steps (FMPy\'s Euler takes a time event at the first step end reaching it, so a time a rounding late is a step late).',
        `    double nextStepTime() const { return startTime_ + static_cast<double>(step_ + 1) * ${doubleLiteral(globalTimeStep)}; }`,
        '',
        '    // A time within rounding of another (a host\'s time summed step by step), as the engine takes an FMU\'s time events.',
        '    static double rounding(double time) { return 1e3 * std::numeric_limits<double>::epsilon() * std::max(1.0, std::abs(time)); }',
        '',
        '    // Whether a held schedule jumps at this time (one of its corners, within rounding): a jump, which crosses nothing.',
        ...(model.schedules.some((schedule) => schedule.hold) ? [
            '    static bool heldCornerAt(double time) {',
            '        for (const auto& schedule : parameterSchedules) {',
            '            if (!schedule.hold) continue;',
            '            for (std::size_t index = 0; index < schedule.count; ++index) if (std::abs(schedule.times[index] - time) <= rounding(time)) return true;',
            '        }',
            '        return false;',
            '    }'
        ] : ['    static bool heldCornerAt(double) { return false; }']),
        '',
        ...actBody,
        '',
        programStartMethod,
        '    void settle() {',
        `        const double globalTimeStep = ${doubleLiteral(globalTimeStep)};`,
        '        const std::vector<double> snapshot = state_;',
        '        (void)globalTimeStep; (void)snapshot;',
        settleBlocks,
        ...[cppFittedStartLines(model, { state: 'state_', indent: '        ', time: 'startTime_' })].filter(Boolean),
        // The algebraic and found states at the start, found afresh from their initial values and kept.
        ...(model.instant ? [
            ...(instantLatchedMember ? ['        instantLatched = nullptr;'] : []),
            '        for (auto& kept : instantKept) kept = konjugate::integrators::InstantKept{};',
            ...model.instant.unknowns.map((index) => `        state_[${index}] = ${doubleLiteral([...model.stateRecord.values()].find((entry) => entry.globalIndex === index).state.initialValue ?? 0)};`),
            ...(reduced ? cppFmuStartProjectionLines(model, { hostSet: new Set(inputVariables.map((variable) => stateIndex.get(variable.stateId))), accept: 'instantKeepAt(konjugate::integrators::InstantSolve::start, startTime_, state_, true);', doubleLiteral })
                : ['        instantKeepAt(konjugate::integrators::InstantSolve::start, startTime_, state_, true);'])
        ] : []),
        '    }',
        '',
        ...instantMembers,
        ...hiddenMembers,
        ...(model.instant ? ['    std::vector<double> instantValues_;', '    bool instantFresh_ = false;'] : []),
        ...(instantLatchedMember ? ['    const std::vector<double>* instantLatched = nullptr;'] : []),
        ...(instantLocated ? [
            '    // The indicators the host read last and the time it read them at, the largest size each has had, and those an event flipped',
            '    // that have not yet been clear of zero.',
            '    double indicatorTime_ = std::numeric_limits<double>::quiet_NaN();',
            '    // Each read at that time: the continuous states, then the indicators.',
            '    std::vector<double> indicatorReads_;',
            '    const double* indicatorsReadNow() const {',
            '        if (!(indicatorTime_ == time_) || indicatorReads_.empty()) return nullptr;',
            ...(continuous.length ? [
                `        constexpr std::size_t width = ${continuous.length + indicatorCount};`,
                `        const double now[${continuous.length}] = { ${continuous.map((state) => `state_[${state}]`).join(', ')} };`,
                '        for (std::size_t end = indicatorReads_.size(); end >= width; end -= width) {',
                '            const double* read = &indicatorReads_[end - width];',
                `            if (std::memcmp(read, now, sizeof(now)) == 0) return read + ${continuous.length};`,
                '        }'
            ] : []),
            `        return &indicatorReads_[indicatorReads_.size() - ${indicatorCount}];`,
            '    }',
            `    std::vector<double> indicatorScales_ = std::vector<double>(${indicatorCount}, 0.0);`,
            `    std::vector<unsigned char> indicatorHeld_ = std::vector<unsigned char>(${indicatorCount}, 0);`
        ] : []),
        '    bool started_ = false;',
        ...(reduced ? ['    std::string startRefusal_;'] : []),
        '    // The host\'s mode, and whether an input was set in Event Mode since the last event update.',
        '    bool inEventMode_ = false;',
        '    bool jumped_ = false;',
        '    double startTime_ = 0.0;',
        '    double time_ = 0.0;',
        '    std::uint64_t step_ = 0;',
        '    bool continuousStatesChanged_ = false;',
        '    bool derivativesFresh_ = false;',
        '    bool jacobianFresh_ = false;',
        '    std::vector<double> derivatives_;',
        '    std::vector<double> jacobian_;',
        ...(model.instant ? ['    std::vector<double> instantSensitivity_;', '    double instantKeptTime_ = 0.0;', `    std::vector<double> instantKeptValues_ = std::vector<double>(${stateVariables.length}, 0.0);`] : []),
        '    std::vector<double> inputJacobian_;',
        ...(located ? [
            '    // The conditions\' latches, kept between calls.',
            '    bool switchingKept_ = false;',
            '    std::vector<double> latches_;',
            '    std::vector<std::size_t> lastFlipped_;',
            '    double lastFired_ = std::numeric_limits<double>::quiet_NaN();'
        ] : []),
        ...(resets ? [
            '    // Whether each reset\'s condition held when last read.',
            '    bool resetsKept_ = false;',
            '    std::vector<unsigned char> resetHeld_;',
            ...(crossings ? ['    std::vector<unsigned char> crossingZero_;'] : [])
        ] : []),
        `    std::vector<double> state_ = { ${stateVariables.map((variable) => doubleLiteral(variable.start)).join(', ')} };`,
        programs.length ? `    const std::vector<double> initialState_ = { ${stateVariables.map((variable) => doubleLiteral(variable.start)).join(', ')} };` : '',
        parameterMembers,
        providerMembers,
        '};',
        '',
        '} // namespace',
        '',
        'std::unique_ptr<konjugate::sdk::v1::ModelExchangeModel> konjugate::sdk::v1::createModelExchangeModel() {',
        '    return std::make_unique<GeneratedModel>();',
        '}',
        ''
    ].join('\n');

    return {
        source: withAsInterpretedDefinition(source.replace('KONJUGATE_STATE_IDENTITY', stateIdentityOf(source)), includes, rounding),
        stateVariables, parameterVariables, outputCount, globalTimeStep, supportsStateCapture: true,
        derivativeVariables, indicatorVariables, providesDirectionalDerivatives,
        // Beside algebraic states each accepted step is told (fmi2CompletedIntegratorStep), where they are kept.
        needsCompletedIntegratorStep: Boolean(model.instant),
        // Per derivative, the variables it depends on (value references), or null for every one.
        dependencies: dependencies.map((entry) => (entry ? [
            ...entry.states.map((global) => stateVariables[global].valueReference),
            ...entry.inputs.map((input) => inputs[input].variable.valueReference)
        ].sort((a, b) => a - b) : null)),
        stepEvents, scheduleCorners, method: 'modelExchange'
    };
}
