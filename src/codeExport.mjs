/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Generates a standalone, single-file C++ or Python program that reproduces one full simulation
// run of the given (already flattened, subsystem/edgeGroup-stripped) project document -- with no
// runtime dependency on the Konjugate engine binary or GUI. See docs/codeExport.md for the
// supported subset and docs/projectSchema.md for the document shape this reads.
//
// Fidelity contract, confirmed against engine/src/executionPlan.cpp and
// engine/src/simulationRunner.cpp, for Euler node by node (the default). Under Runge–Kutta 4 (the run configuration's method,
// docs/proposals/integrators.md) the program instead steps the whole model at once, stage by stage, through the engine's own
// stepping code (engine/include/konjugate/integrators/rungeKutta4.hpp, pasted in, or its Python port), every node reading every
// node's stage values; a term written as a program is evaluated once per global step and held, as the engine holds it:
//   - each global step takes one frozen copy of the whole state vector ("snapshot"); a node's own
//     states evolve through a local, substep-updated working copy SEEDED FROM that snapshot, while
//     a binding into another node's state always reads the frozen snapshot value, for every
//     substep of every node, the whole step through. A node's freshly computed states are only
//     committed back into the global vector after every node has finished the step.
//   - contributions targeting the same state are summed in a fixed order: a node's own source
//     terms in their JSON order, then edges that touch this node in document order (a
//     bidirectional edge's negated "other side" contribution is generated independently from the
//     same expression/bindings, re-evaluated for that side, not reused as a cached number).
//   - a contribution's finalized value (post negation) must be finite or the run aborts, exactly
//     like the engine's per-task check -- sub-expression NaN/Infinity is not itself an error.

import { resolveSharedParameters } from './sharedParameters.mjs';
import { exportNoticeLines } from './ownership.mjs';
import { programSettlesUpdates, saysKinds, sourceTermStateId, stateKinds, termsReachingStates } from './ratesAndUpdates.mjs';
import { integrationMethod, methodOf, stepsPerGlobalStepOf, toleranceOf } from './integrationMethods.mjs';
import { differentiateNode } from './expressionDerivative.mjs';
import { resetsCpp, resetsPython } from './integratorSources.mjs';
import { relationshipResetsOnly, resetKickTerm, splitResetCrossing } from './resets.mjs';
import { bdfCpp, bdfPython, stepScratchCpp, dormandPrince54Cpp, dormandPrince54Python, tsit5Cpp, tsit5Python, eventsCpp, eventsPython, linearSolveCpp, rodas4Cpp, rodas4Python, rodas5pCpp, rodas5pPython, rungeKutta4Cpp,
    rungeKutta4Python, stiffSystemCpp, stiffSystemPython, instantSolveCpp, instantSolvePython } from './integratorSources.mjs';
import { programSourceVersion } from './providerTemplate.mjs';
import { blankComments } from './programConversion.mjs';
import { programSdkCpp, programSdkPython } from './programSdkSources.mjs';
import { parseUnit } from './units.mjs';
import { loopedLines, resetArrayLoopNames, oneEndedComparisonKey, patternExpressionEnds, canonicalPatternComparison, patternSymbolTexts, patternArraySetupLines, emitPatternContribution } from './arrayLoops.mjs';
import { arrayMemberName, arrayMembers, canonicalJson, expandMember, memberCount } from './relationshipArrays.mjs';
import { LocalizedError, messagePart } from './i18n.mjs';
import { fittedForExport } from './fittedLowering.mjs';
import { conditionGroups, conditionsOf, relationshipHoldsOnly } from './conditions.mjs';
import { balanceReads } from './algebraicStates.mjs';
import { compileInstantSystem, relatchInstant, cppChainSolveLines, cppDerivedLines, cppDerivedProjection, cppInstantBlockView, cppUpdateRingSolver, cppInstantLines, cppInstantStepEvents, heldPartsOf, instantSettingsOf, instantSymbolTexts, pythonChainSolveLines, pythonDerivedLines, pythonDerivedProjection, pythonInstantClasses, pythonUpdateRingSolver, pythonInstantLines } from './constraintExport.mjs';

// The Rosenbrock methods, Rodas4 and Rodas5P: the same machinery (Jacobian, linear algebra, controller, events), their steps apart.
const isRosenbrock = (method) => method === 'rodas4' || method === 'rodas5p';
// The explicit 5(4) pairs, Dormand–Prince 5(4) and Tsit5: the same scheme, controller and memory, other coefficients.
const isExplicitPair = (method) => method === 'dormandPrince54' || method === 'tsit5';

const numericLiteralPattern = /^-?\d+(\.\d+)?([eE]-?\d+)?$/;

const minimumArgumentCounts = {
    Negate: 1, Divide: 2, Power: 2, Sqrt: 1, Abs: 1, Exp: 1, Ln: 1, Log: 1, Sin: 1, Cos: 1, Tan: 1, Arcsin: 1, Arccos: 1, Arctan: 1, Arctan2: 2, Sinh: 1, Cosh: 1, Tanh: 1,
    Arsinh: 1, Arcosh: 1, Artanh: 1, Min: 2, Max: 2, Sec: 1, Csc: 1, Cot: 1, Sign: 1, Floor: 1, Ceil: 1, Erf: 1,
    Which: 2, Less: 2, LessEqual: 2, Greater: 2, GreaterEqual: 2, Equal: 2, NotEqual: 2, EqualWithin: 3, NotEqualWithin: 3, And: 2, Or: 2, Not: 1
};

// Max and Min of more than two from the left, max(max(a, b), c), as the engine works them out.
const folded = (name) => (args) => args.slice(1).reduce((result, argument) => `${name}(${result}, ${argument})`, args[0]);

// Chained comparisons (0 < x < 1) hold only when every adjacent pair does, matching the engine.
function chainedComparison(symbol, joiner) {
    return (args) => `(${args.slice(1).map((right, index) => `(${args[index]} ${symbol} ${right})`).join(` ${joiner} `)})`;
}

// = and ≠ within a tolerance, as the engine decides them (equalWithin, engine/include/executionPlan.hpp; docs/proposals/equalityTolerance.md):
// equal when they differ by at most the tolerance times the larger of 1 and their size, 10^-12 unless the comparison has its own.
const exportedEqualityTolerance = '1e-12';
const cppEqual = (left, right, tolerance) => `([](double a, double b, double e) { return a == b || std::abs(a - b) <= e * std::fmax(1.0, std::fmax(std::abs(a), std::abs(b))); })(${left}, ${right}, ${tolerance})`;
const pythonEqual = (left, right, tolerance) => `(lambda a, b, e: a == b or abs(a - b) <= e * max(1.0, abs(a), abs(b)))(${left}, ${right}, ${tolerance})`;
const chainedEqual = (equal, joiner) => (args) => `(${args.slice(1).map((right, index) => equal(args[index], right, exportedEqualityTolerance)).join(` ${joiner} `)})`;

// "Which" is (condition, value) pairs; the last condition is always true once validated, so it
// becomes the final else. Anything else falls through to NaN, which fails the run the same way the
// engine's "no branch matched" error does.
function whichEmitter(conditional, fallback) {
    return (args, nodes) => {
        const lastIsOtherwise = nodes.length >= 2 && nodes[nodes.length - 2].boolean === true;
        const pairs = lastIsOtherwise ? args.length - 2 : args.length;
        let result = lastIsOtherwise ? args[args.length - 1] : fallback;
        for (let index = pairs - 2; index >= 0; index -= 2) result = conditional(args[index], args[index + 1], result);
        return result;
    };
}

export const cppOperators = {
    Add: (args) => (args.length ? `(${args.join(' + ')})` : '0.0'),
    Multiply: (args) => (args.length ? `(${args.join(' * ')})` : '1.0'),
    // A negative literal negated (index reduction's derivatives keep -(-c), as the engine does) in parentheses: C++ reads `--` as a decrement.
    Negate: (args) => (args[0].startsWith('-') ? `(-(${args[0]}))` : `(-${args[0]})`),
    Divide: (args) => `(${args[0]} / ${args[1]})`,
    Power: (args) => `std::pow(${args[0]}, ${args[1]})`,
    Sqrt: (args) => `std::sqrt(${args[0]})`,
    Abs: (args) => `std::abs(${args[0]})`,
    Exp: (args) => `std::exp(${args[0]})`,
    Ln: (args) => `std::log(${args[0]})`,
    // The natural logarithm, or to the base given second, as the engine works it out.
    Log: (args) => (args.length === 2 ? `(std::log(${args[0]}) / std::log(${args[1]}))` : `std::log(${args[0]})`),
    Sin: (args) => `std::sin(${args[0]})`,
    Cos: (args) => `std::cos(${args[0]})`,
    Tan: (args) => `std::tan(${args[0]})`,
    Arcsin: (args) => `std::asin(${args[0]})`,
    Arccos: (args) => `std::acos(${args[0]})`,
    Arctan: (args) => `std::atan(${args[0]})`,
    Arctan2: (args) => `std::atan2(${args[0]}, ${args[1]})`,
    Sinh: (args) => `std::sinh(${args[0]})`,
    Cosh: (args) => `std::cosh(${args[0]})`,
    Tanh: (args) => `std::tanh(${args[0]})`,
    Arsinh: (args) => `std::asinh(${args[0]})`,
    Arcosh: (args) => `std::acosh(${args[0]})`,
    Artanh: (args) => `std::atanh(${args[0]})`,
    Min: folded('std::min'),
    Max: folded('std::max'),
    Sec: (args) => `(1.0 / std::cos(${args[0]}))`,
    Csc: (args) => `(1.0 / std::sin(${args[0]}))`,
    Cot: (args) => `(std::cos(${args[0]}) / std::sin(${args[0]}))`,
    // Zero and NaN as they are, as the engine's sign.
    Sign: (args) => `([](double v) { return v > 0 ? 1.0 : v < 0 ? -1.0 : v; })(${args[0]})`,
    Floor: (args) => `std::floor(${args[0]})`,
    Ceil: (args) => `std::ceil(${args[0]})`,
    Erf: (args) => `std::erf(${args[0]})`,
    Which: whichEmitter((condition, value, otherwise) => `(${condition} ? ${value} : ${otherwise})`, 'std::nan("")'),
    Less: chainedComparison('<', '&&'),
    LessEqual: chainedComparison('<=', '&&'),
    Greater: chainedComparison('>', '&&'),
    GreaterEqual: chainedComparison('>=', '&&'),
    Equal: chainedEqual(cppEqual, '&&'),
    NotEqual: (args) => `(!${cppEqual(args[0], args[1], exportedEqualityTolerance)})`,
    EqualWithin: (args) => cppEqual(args[0], args[1], args[2]),
    NotEqualWithin: (args) => `(!${cppEqual(args[0], args[1], args[2])})`,
    And: (args) => `(${args.join(' && ')})`,
    Or: (args) => `(${args.join(' || ')})`,
    Not: (args) => `(!${args[0]})`,
    True: 'true',
    False: 'false'
};

// math.pow/math.sqrt/math.log (and math.asin/math.acos/math.acosh/math.atanh, math.floor/math.ceil) raise ValueError on inputs where
// std::pow/std::sqrt/std::log would return NaN (e.g. sqrt of a negative number) instead of propagating a non-finite
// value the same way -- an acceptable, documented divergence (docs/codeExport.md) rather than a wrong-physics
// bug, since both forms fail loudly rather than silently continuing with bad data.
export const pythonOperators = {
    Add: (args) => (args.length ? `(${args.join(' + ')})` : '0.0'),
    Multiply: (args) => (args.length ? `(${args.join(' * ')})` : '1.0'),
    Negate: (args) => `(-${args[0]})`,
    // As C++ and the engine divide (IEEE 754): by zero a signed infinity, or NaN for 0/0, where Python would raise ZeroDivisionError; the
    // checks after it then name what gave the value, as theirs do (pythonDivide, written into the program when it divides).
    Divide: (args) => `_divide(${args[0]}, ${args[1]})`,
    Power: (args) => `math.pow(${args[0]}, ${args[1]})`,
    Sqrt: (args) => `math.sqrt(${args[0]})`,
    Abs: (args) => `abs(${args[0]})`,
    Exp: (args) => `math.exp(${args[0]})`,
    Ln: (args) => `math.log(${args[0]})`,
    Log: (args) => (args.length === 2 ? `_divide(math.log(${args[0]}), math.log(${args[1]}))` : `math.log(${args[0]})`),
    Sin: (args) => `math.sin(${args[0]})`,
    Cos: (args) => `math.cos(${args[0]})`,
    Tan: (args) => `math.tan(${args[0]})`,
    Arcsin: (args) => `math.asin(${args[0]})`,
    Arccos: (args) => `math.acos(${args[0]})`,
    Arctan: (args) => `math.atan(${args[0]})`,
    Arctan2: (args) => `math.atan2(${args[0]}, ${args[1]})`,
    Sinh: (args) => `math.sinh(${args[0]})`,
    Cosh: (args) => `math.cosh(${args[0]})`,
    Tanh: (args) => `math.tanh(${args[0]})`,
    Arsinh: (args) => `math.asinh(${args[0]})`,
    Arcosh: (args) => `math.acosh(${args[0]})`,
    Artanh: (args) => `math.atanh(${args[0]})`,
    Min: folded('min'),
    Max: folded('max'),
    Sec: (args) => `_divide(1.0, math.cos(${args[0]}))`,
    Csc: (args) => `_divide(1.0, math.sin(${args[0]}))`,
    Cot: (args) => `_divide(math.cos(${args[0]}), math.sin(${args[0]}))`,
    Sign: (args) => `(lambda v: 1.0 if v > 0 else (-1.0 if v < 0 else v))(${args[0]})`,
    // math.floor and math.ceil give an int (and raise on NaN and infinity, as math.sqrt does on a negative number).
    Floor: (args) => `float(math.floor(${args[0]}))`,
    Ceil: (args) => `float(math.ceil(${args[0]}))`,
    Erf: (args) => `math.erf(${args[0]})`,
    Which: whichEmitter((condition, value, otherwise) => `(${value} if ${condition} else ${otherwise})`, "float('nan')"),
    Less: chainedComparison('<', 'and'),
    LessEqual: chainedComparison('<=', 'and'),
    Greater: chainedComparison('>', 'and'),
    GreaterEqual: chainedComparison('>=', 'and'),
    Equal: chainedEqual(pythonEqual, 'and'),
    NotEqual: (args) => `(not ${pythonEqual(args[0], args[1], exportedEqualityTolerance)})`,
    EqualWithin: (args) => pythonEqual(args[0], args[1], args[2]),
    NotEqualWithin: (args) => `(not ${pythonEqual(args[0], args[1], args[2])})`,
    And: (args) => `(${args.join(' and ')})`,
    Or: (args) => `(${args.join(' or ')})`,
    Not: (args) => `(not ${args[0]})`,
    True: 'True',
    False: 'False'
};

// Always a floating-point literal, in C++ as in Python: "75" would be an int in C++, where 1 / 2 is 0 and std::min(75,
// x) with x a double does not compile. String() already writes a large or small value with an exponent (1e+21), which
// is a double.
export function doubleLiteral(value) {
    if (!Number.isFinite(value)) throw new LocalizedError('codeExport.nonFinite', { value: String(value) });
    if (Object.is(value, -0)) return '-0.0';
    const text = String(value);
    return /[.e]/.test(text) ? text : `${text}.0`;
}

function csvField(value) {
    return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value; // i18n-ignore: quotes a CSV value
}

export function compileExpressionNode(node) {
    if (Array.isArray(node)) {
        const [operator, ...args] = node;
        return { op: operator, args: args.map(compileExpressionNode) };
    }
    const text = String(node);
    if (text === 'True' || text === 'False') return { boolean: text === 'True' };
    return numericLiteralPattern.test(text) ? { literal: Number(text) } : { symbol: text };
}

// A contribution reads the substep's start time; an algebraic term reads the instant of the states it
// is computed from, which the emitted code holds in algebraicTime (see cppAlgebraicLines).
const timeTexts = {
    cpp: { start: 'stepTime', algebraic: 'algebraicTime', reset: 'resetTime' },
    python: { start: 'step_time', algebraic: 'algebraic_time', reset: 'reset_time' }
};

// A parameter that follows a stored schedule reads it at the instant the engine resolves it: the
// substep's start for a derivative, the algebraic instant for an algebraic term.
const scheduleCalls = {
    cpp: (index, time) => `scheduleValue(${index}, ${timeTexts.cpp[time]})`,
    python: (index, time) => `schedule_value(${index}, ${timeTexts.python[time]})`
};

// The text a symbol entry reads as in `language`: a time, a scheduled parameter's lookup, or its
// fixed text (a literal, a state slot, or an FMU member).
export function symbolText(value, language) {
    if (value.time) return timeTexts[language][value.time];
    if (value.schedule !== undefined) return scheduleCalls[language](value.schedule, value.scheduleTime);
    return value.text;
}

export function symbolTexts(symbols, language) {
    return new Map(Array.from(symbols, ([key, value]) => [key, symbolText(value, language)]));
}

function emitExpressionText(node, symbols, operators) {
    if ('literal' in node) return doubleLiteral(node.literal);
    if ('boolean' in node) return operators[node.boolean ? 'True' : 'False'];
    if ('symbol' in node) {
        const resolved = symbols.get(node.symbol);
        if (!resolved) throw new Error(`Unknown executable symbol: ${node.symbol}.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        return resolved;
    }
    const emitter = operators[node.op];
    if (!emitter) throw new Error(`Unsupported executable operation: ${node.op}.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    const minimum = minimumArgumentCounts[node.op] ?? 0;
    if (node.args.length < minimum) throw new Error(`An expression is missing an argument for ${node.op}.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    return emitter(node.args.map((argument) => emitExpressionText(argument, symbols, operators)), node.args);
}

// Whether an expression multiplies: a product a C++ compiler contracting multiply-adds could fuse with a sum, in the expression or in the
// code around it (a switching function's left - right).
const multiplies = (node) => node.op === 'Multiply' || (node.args ?? []).some(multiplies);

// An expression as code. In C++, one that multiplies is written in KONJUGATE_AS_INTERPRETED (cppAsInterpretedDefinition), each
// operation rounded on its own as the engine's interpreter rounds it (engine/src/executionPlan.cpp, runInstructions): on macOS, where the
// engine and the code Konjugate builds contract multiply-adds (engine/src/cppToolchain.cpp, fpContractFlag), the compiler would otherwise
// round a * b + c once where the engine rounds it twice. What the engine works out in its own C++ (an Euler step, a schedule, a unit
// conversion) is written as the same C++ outside expressions, and rounds as the engine's build does.
export function emitExpression(node, symbols, operators) {
    const text = emitExpressionText(node, symbols, operators);
    return (operators === cppOperators || operators.asInterpreted) && multiplies(node) ? `KONJUGATE_AS_INTERPRETED(${text})` : text;
}

// C++ as cppOperators writes it, but a power through derivedPow (constraintExport.mjs cppDerivedProjection), std::pow called at run time as the
// engine calls it: a compiler turns std::pow(x, 2.0) into x * x, which rounds differently where the library's pow is not correctly rounded.
// For index reduction's derived conditions, new code whose positions are squared nearly always.
export const cppRuntimePowerOperators = { ...cppOperators, Power: (args) => `derivedPow(${args[0]}, ${args[1]})`, asInterpreted: true };

// ---- event location (docs/proposals/integrators.md, Event location): as engine/src/eventLocation.cpp, every comparison by order in a
// Which condition of a Rate term written as an equation becomes a switching function, g = left - right, and the term reads the condition's
// latch instead of comparing, so the exported program locates the same events. ----

const orderings = { Less: 0, LessEqual: 1, Greater: 2, GreaterEqual: 3 };

// Rewrites each Rate equation's mathJson in the whole-model nodes, adding a latch symbol for each comparison of a condition; returns the
// switching functions, each with its node's plan, the comparison's two sides and the term's symbols.
export const switchingCount = (functions) => functions?.totalCount ?? functions?.length ?? 0;
export const hasWholeResets = (functions) => (functions?.resets?.length ?? 0) > 0 || (functions?.patternResets?.length ?? 0) > 0;
export const hasWholeCrossings = (functions) => wholeCrossings(functions).length > 0 || (functions?.patternCrossings?.length ?? 0) > 0;

export function latchConditions(model) {
    const functions = [];
    const dedupOneEnded = new Map();
    const dedupArrayFn = (comparison, left, right, symbols, fallbackNodeIndex, isReset = false, arrayId = null) => {
        if (arrayId == null) return null;
        const resolved = oneEndedComparisonKey(comparison, left, right, symbols, model, fallbackNodeIndex);
        if (!resolved) return null;
        const fullKey = `${isReset ? 'R' : 'T'}:${resolved.key}`;
        if (dedupOneEnded.has(fullKey)) return dedupOneEnded.get(fullKey);
        const fnIndex = functions.length;
        functions.push({ nodeIndex: resolved.nodeIndex, plan: model.nodePlans[resolved.nodeIndex] ?? model.nodePlans[fallbackNodeIndex], comparison, left, right, symbols: resolved.symbols, ...(isReset ? { reset: true } : {}), arrayId });
        dedupOneEnded.set(fullKey, fnIndex);
        return fnIndex;
    };
    model.nodePlans.forEach((plan, nodeIndex) => {
        for (const contribution of plan.contributions) {
            if (contribution.implementation || contribution.patternLoop) continue;
            const usedLatches = new Set();
            const latch = (comparison, left, right) => {
                const reused = dedupArrayFn(comparison, left, right, contribution.symbols, nodeIndex, false, contribution.arrayId);
                const idx = reused !== null ? reused : functions.length;
                if (reused === null) functions.push({ nodeIndex, plan, comparison, left, right, symbols: contribution.symbols });
                usedLatches.add(idx);
                return `__latch${idx}`;
            };
            const condition = (expression) => {
                if (Array.isArray(expression) && expression[0] in orderings && expression.length >= 3) {
                    const comparison = orderings[expression[0]];
                    const reads = [];
                    for (let pair = 1; pair + 1 < expression.length; ++pair) reads.push(latch(comparison, expression[pair], expression[pair + 1]));
                    return reads.length === 1 ? reads[0] : ['And', ...reads];
                }
                if (Array.isArray(expression) && ['And', 'Or', 'Not'].includes(expression[0])) return [expression[0], ...expression.slice(1).map(condition)];
                return walk(expression);
            };
            const walk = (expression) => {
                if (!Array.isArray(expression)) return expression;
                if (expression[0] === 'Which') {
                    const args = expression.slice(1);
                    return ['Which', ...args.map((argument, index) => (index % 2 === 0 && index + 1 < args.length ? condition(argument) : walk(argument)))];
                }
                return [expression[0], ...expression.slice(1).map(walk)];
            };
            const rewritten = walk(contribution.mathJson);
            if (!usedLatches.size) continue;
            contribution.mathJson = rewritten;
            contribution.symbols = new Map(contribution.symbols);
            for (const index of usedLatches) {
                contribution.symbols.set(`__latch${index}`, { text: `switching.latches[${index}]`, comment: 'the condition, latched through the step' });
            }
        }
    });
    // Algebraic states' parts with conditions after every term's (docs/proposals/algebraicConstraints.md, Events and resets): latched as the
    // terms are, node by node, each node's parts in the order the instant system sums them (eventLocation.cpp's latched residual nodes), kept
    // beside the parts as they are (the start's solve reads its conditions as they hold); the blocks' matrices then differentiated from them.
    if (model.instant) {
        let latchedAny = false;
        model.nodePlans.forEach((plan, nodeIndex) => {
            for (const part of plan.residualParts ?? []) {
                if (part.implementation || part.patternLoop) continue;
                const used = new Set();
                const latch = (comparison, left, right) => {
                    used.add(functions.length);
                    functions.push({ nodeIndex, plan, comparison, left, right, symbols: part.symbols });
                    return `__latch${functions.length - 1}`;
                };
                const condition = (expression) => {
                    if (Array.isArray(expression) && expression[0] in orderings && expression.length >= 3) {
                        const comparison = orderings[expression[0]];
                        const reads = [];
                        for (let pair = 1; pair + 1 < expression.length; ++pair) reads.push(latch(comparison, expression[pair], expression[pair + 1]));
                        return reads.length === 1 ? reads[0] : ['And', ...reads];
                    }
                    if (Array.isArray(expression) && ['And', 'Or', 'Not'].includes(expression[0])) return [expression[0], ...expression.slice(1).map(condition)];
                    return walk(expression);
                };
                const walk = (expression) => {
                    if (!Array.isArray(expression)) return expression;
                    if (expression[0] === 'Which') {
                        const args = expression.slice(1);
                        return ['Which', ...args.map((argument, index) => (index % 2 === 0 && index + 1 < args.length ? condition(argument) : walk(argument)))];
                    }
                    return [expression[0], ...expression.slice(1).map(walk)];
                };
                const rewritten = walk(part.mathJson);
                if (!used.size) continue;
                const symbols = new Map(part.symbols);
                for (const index of used) {
                    symbols.set(`__latch${index}`, { text: `(*instantLatched)[${index}]`, python: `instant_latched[0][${index}]`, latch: true, comment: 'the condition, latched through the step' });
                }
                part.latched = { mathJson: rewritten, symbols };
                latchedAny = true;
            }
        });
        if (latchedAny) relatchInstant(model);
    }
    // Each reset's condition after every term's, as the engine compiles them (docs/proposals/resetAtEvent.md): its comparisons functions of
    // their own, armed again once clear of what they overshot, and the reset's condition read from their latches. A model without resets
    // numbers its functions as before.
    functions.resets = [];
    model.nodePlans.forEach((plan, nodeIndex) => {
        for (const reset of plan.resets ?? []) {
            const latches = new Map();
            const latch = (comparison, left, right) => {
                const key = `__latch${functions.length}`;
                latches.set(key, { text: `switching.latches[${functions.length}]`, python: `switching.latches[${functions.length}]` });
                functions.push({ nodeIndex, plan, comparison, left, right, symbols: reset.symbols, reset: true });
                return key;
            };
            const condition = (expression) => {
                if (Array.isArray(expression) && expression[0] in orderings && expression.length >= 3) {
                    const comparison = orderings[expression[0]];
                    const reads = [];
                    for (let pair = 1; pair + 1 < expression.length; ++pair) reads.push(latch(comparison, expression[pair], expression[pair + 1]));
                    return reads.length === 1 ? reads[0] : ['And', ...reads];
                }
                if (Array.isArray(expression) && ['And', 'Or', 'Not'].includes(expression[0])) return [expression[0], ...expression.slice(1).map(condition)];
                return expression;
            };
            const latched = condition(reset.condition);
            const crossingFunction = crossingFunctionOf(functions, nodeIndex, plan, reset);
            functions.resets.push({ nodeIndex, plan, reset, latched, latches, crossingFunction, globalIndex: model.stateRecord.get(plan.node.states[reset.stateLocalIndex].id).globalIndex });
        }
    });
    // The relationships' resets after the nodes' (stage 3): their comparisons read the whole vector, each a function of the node whose state
    // the reset sets.
    for (const reset of model.relationshipResets ?? []) {
        const nodeIndex = reset.nodeIndex;
        const plan = model.nodePlans[nodeIndex];
        const latches = new Map();
        const latch = (comparison, left, right) => {
            const reused = dedupArrayFn(comparison, left, right, reset.symbols, nodeIndex, true, reset.arrayId);
            if (reused !== null) {
                const key = `__latch${reused}`;
                latches.set(key, { text: `switching.latches[${reused}]`, python: `switching.latches[${reused}]` });
                return key;
            }
            const key = `__latch${functions.length}`;
            latches.set(key, { text: `switching.latches[${functions.length}]`, python: `switching.latches[${functions.length}]` });
            functions.push({ nodeIndex, plan, comparison, left, right, symbols: reset.symbols, reset: true });
            return key;
        };
        const condition = (expression) => {
            if (Array.isArray(expression) && expression[0] in orderings && expression.length >= 3) {
                const comparison = orderings[expression[0]];
                const reads = [];
                for (let pair = 1; pair + 1 < expression.length; ++pair) reads.push(latch(comparison, expression[pair], expression[pair + 1]));
                return reads.length === 1 ? reads[0] : ['And', ...reads];
            }
            if (Array.isArray(expression) && ['And', 'Or', 'Not'].includes(expression[0])) return [expression[0], ...expression.slice(1).map(condition)];
            return expression;
        };
        const first = functions.length;
        const latched = condition(reset.condition);
        let crossingFunction = null;
        if (reset.crossing) {
            const reused = dedupArrayFn(orderings.GreaterEqual, reset.crossing.left, reset.crossing.right, reset.symbols, nodeIndex, true, reset.arrayId);
            crossingFunction = reused !== null ? reused : crossingFunctionOf(functions, nodeIndex, plan, reset);
        }
        for (let index = first; index < functions.length; ++index) functions[index].arrayId = reset.arrayId ?? null;
        functions.resets.push({ nodeIndex, plan, reset, latched, latches, crossingFunction, globalIndex: reset.globalIndex, relationship: true });
    }
    const patternArrays = model.patternArrays ?? [];
    if (!patternArrays.length) return functions;

    let totalCount = functions.length;
    const patternGroups = [];
    const patternResets = [];
    const patternCrossings = [];
    const nodeGroupCache = new Map();
    const usedNodesKey = (used) => used.map((flag) => (flag ? '1' : '0')).join('');

    const allocatePatternComparison = (arrayPlan, arrayIndex, symbols, comparison, left, right, isReset) => {
        const { oneEnded, ends } = patternExpressionEnds([left, right], symbols);
        if (oneEnded) {
            // A comparison reading neither end (the time, a parameter, a state of a fixed node) gives the same value for every node, so it is
            // read through the member's target, a node the array uses (its function table has an entry there), as every caller can index.
            const activeEnd = ends.size === 1 ? [...ends][0] : 'target';
            const usedMask = arrayPlan.usedAnyMask;
            const nodeFnByNode = new Array(arrayPlan.nodes.length).fill(0);
            let activeCount = 0;
            usedMask.forEach((used) => { if (used) activeCount += 1; });
            const canonKey = `${arrayIndex}:${isReset ? 'R' : 'T'}:${usedNodesKey(usedMask)}:${canonicalPatternComparison(comparison, left, right, symbols, activeEnd)}`;
            let group = nodeGroupCache.get(canonKey);
            if (!group) {
                const groupIndex = patternGroups.length;
                const baseFn = totalCount;
                let k = 0;
                for (let u = 0; u < arrayPlan.nodes.length; ++u) {
                    nodeFnByNode[u] = usedMask[u] ? baseFn + k++ : -1;
                }
                const rewriteEnd = (val) => (val.kind === 'nodeState' ? { ...val, end: 'node' } : val);
                const groupSymbols = new Map(Array.from(symbols, ([key, val]) => [key, rewriteEnd(val)]));
                group = { kind: 'sharedNode', arrayIndex, groupIndex, baseFn, count: activeCount, nodeFnByNode, usedMask, comparison, left, right, symbols: groupSymbols, isReset };
                patternGroups.push(group);
                nodeGroupCache.set(canonKey, group);
                totalCount += activeCount;
            }
            return { kind: 'latch', groupIndex: group.groupIndex, end: activeEnd, comparison, shared: true };
        }
        arrayPlan.hasTwoEndedSwitching = true;
        const groupIndex = patternGroups.length;
        const baseFn = totalCount;
        const count = arrayPlan.activeCount;
        const group = { kind: 'perMember', arrayIndex, groupIndex, baseFn, count, comparison, left, right, symbols, isReset };
        patternGroups.push(group);
        totalCount += count;
        return { kind: 'latch', groupIndex, baseFn, end: 'pair', comparison, shared: false };
    };

    patternArrays.forEach((arrayPlan, arrayIndex) => {
        if (arrayPlan.hasEquation && arrayPlan.equationTemplate?.mathJson) {
            const tpl = arrayPlan.equationTemplate;
            const latchSpecs = new Map();
            const walkCondition = (expr) => {
                if (Array.isArray(expr) && expr[0] in orderings && expr.length >= 3) {
                    const cmp = orderings[expr[0]];
                    const reads = [];
                    for (let p = 1; p + 1 < expr.length; ++p) {
                        const spec = allocatePatternComparison(arrayPlan, arrayIndex, tpl.symbols, cmp, expr[p], expr[p + 1], false);
                        const symKey = `__patLatch${latchSpecs.size}`;
                        latchSpecs.set(symKey, spec);
                        reads.push(symKey);
                    }
                    return reads.length === 1 ? reads[0] : ['And', ...reads];
                }
                if (Array.isArray(expr) && ['And', 'Or', 'Not'].includes(expr[0])) return [expr[0], ...expr.slice(1).map(walkCondition)];
                return walkExpr(expr);
            };
            const walkExpr = (expr) => {
                if (!Array.isArray(expr)) return expr;
                if (expr[0] === 'Which') {
                    const args = expr.slice(1);
                    return ['Which', ...args.map((arg, idx) => (idx % 2 === 0 && idx + 1 < args.length ? walkCondition(arg) : walkExpr(arg)))];
                }
                return [expr[0], ...expr.slice(1).map(walkExpr)];
            };
            const rewritten = walkExpr(tpl.mathJson);
            if (latchSpecs.size > 0) {
                tpl.mathJson = rewritten;
                for (const [k, v] of latchSpecs) tpl.symbols.set(k, v);
                for (const plan of model.nodePlans) {
                    for (const c of plan.contributions) {
                        if (c.patternLoop?.arrayIndex === arrayIndex) {
                            c.patternLoop.mathJson = rewritten;
                            for (const [k, v] of latchSpecs) c.patternLoop.symbols.set(k, v);
                        }
                    }
                }
            }
        }
        let resetOffset = functions.resets.length + patternResets.reduce((sum, entry) => sum + entry.arrayPlan.activeCount * entry.slots.length, 0);
        if (arrayPlan.resets.length) {
            const slots = arrayPlan.resets.map((reset, slotIndex) => {
                const latches = new Map();
                const cond = (expr) => {
                    if (Array.isArray(expr) && expr[0] in orderings && expr.length >= 3) {
                        const cmp = orderings[expr[0]];
                        const reads = [];
                        for (let p = 1; p + 1 < expr.length; ++p) {
                            const spec = allocatePatternComparison(arrayPlan, arrayIndex, reset.symbols, cmp, expr[p], expr[p + 1], true);
                            const symKey = `__patResetLatch${slotIndex}_${latches.size}`;
                            latches.set(symKey, spec);
                            reads.push(symKey);
                        }
                        return reads.length === 1 ? reads[0] : ['And', ...reads];
                    }
                    if (Array.isArray(expr) && ['And', 'Or', 'Not'].includes(expr[0])) return [expr[0], ...expr.slice(1).map(cond)];
                    return expr;
                };
                const latched = cond(reset.condition);
                let crossingSpec = null;
                if (reset.crossing) {
                    crossingSpec = allocatePatternComparison(arrayPlan, arrayIndex, reset.symbols, orderings.GreaterEqual, reset.crossing.left, reset.crossing.right, true);
                    patternCrossings.push({ arrayIndex, resetOffset, slotCount: arrayPlan.resets.length, slotIndex, crossingSpec, direction: reset.crossing.direction, crossingGroupIndex: crossingSpec.groupIndex });
                }
                return { slotIndex, reset, latched, latches, crossingSpec };
            });
            patternResets.push({ arrayIndex, arrayPlan, resetOffset, slots });
        }
    });
    for (const g of patternGroups) if (g.kind === 'sharedNode') g.nodeFnByNode = g.nodeFnByNode.map((x) => (x < 0 ? totalCount : x));
    functions.totalCount = totalCount;
    functions.patternGroups = patternGroups;
    functions.patternResets = patternResets;
    functions.patternCrossings = patternCrossings;
    return functions;
}

// A reset's crossing as a switching function of its own, g = a - b >= 0, after its guard's comparisons (its flips are the crossings, read by
// no latch): its index, or null for a reset without one.
function crossingFunctionOf(functions, nodeIndex, plan, reset) {
    if (!reset.crossing) return null;
    functions.push({ nodeIndex, plan, comparison: orderings.GreaterEqual, left: reset.crossing.left, right: reset.crossing.right, symbols: reset.symbols, reset: true });
    return functions.length - 1;
}

// Whether a model's resets hold a crossing: anywhere, and in a relationship's.
const hasRelationshipCrossings = (model) => (model.relationshipResets ?? []).some((reset) => reset.crossing) || (model.patternArrays ?? []).some((array) => array.resets.some((reset) => reset.crossing));
const planHasCrossings = (plan) => (plan.resets ?? []).some((reset) => reset.crossing);
// The crossing flags, as the Resets constructor's last argument (written only where one is a crossing, so a model without reads as before).
const cppCrossingArgument = (resets) => (resets.some((reset) => reset.crossing) ? `, std::vector<unsigned char>{ ${resets.map((reset) => (reset.crossing ? 1 : 0)).join(', ')} }` : '');
const pythonCrossingArgument = (resets) => (resets.some((reset) => reset.crossing) ? `, [${resets.map((reset) => (reset.crossing ? 1 : 0)).join(', ')}]` : '');

// Under a whole-model method (docs/proposals/resetAtEvent.md): each reset's condition read from its comparisons' latches, its new value
// from its node's states in the whole vector just before the instant, and `resets`, which applies them (resets.hpp) with the latches read
// again after each round; `resetting`, the events the method is given, applying them after an event it lands on; and applyWholeResets,
// which a global step's instant calls too. A global step that has used up its events while resets fire stops, as the engine's Zeno guard.
function emitPatternMemberCheckCpp(arrayPlan, arrayIndex, offsetExpr, slotVar, memberVar, stateNames, indent) {
    const defName = 'name' in arrayPlan.rawDefinition ? `"${cppStringText(arrayPlan.rawDefinition.name)}"` : null;
    const memberNameExpr = arrayPlan.perMemberNames
        ? `arr${arrayIndex}_names[${memberVar}]`
        : defName ?? (arrayPlan.pattern === 'pairs'
            // A list of pairs has no node list: a member is named by its number, as the engine names it (arrayMemberName).
            ? `(std::string("${cppStringText(arrayPlan.name)} ") + std::to_string(pair.member + 1))`
            : `(std::string("${cppStringText(arrayPlan.name)} ") + std::to_string(pair.src + 1) + "\u2013" + std::to_string(pair.dst + 1))`);
    return [
        `${indent}if (resets.endless && resets.culprit >= ${offsetExpr} && resets.culprit < ${offsetExpr} + arr${arrayIndex}_pairs.size() * ${stateNames.length}) {`,
        `${indent}    const std::size_t off = resets.culprit - ${offsetExpr};`,
        `${indent}    const auto& ${memberVar === 'pair.member' ? 'pair' : 'pair'} = arr${arrayIndex}_pairs[off / ${stateNames.length}];`,
        `${indent}    const std::size_t ${slotVar} = off % ${stateNames.length};`,
        `${indent}    const std::string memberTitle = ${memberNameExpr};`,
        ...stateNames.map((stateName, si) => `${indent}    if (${slotVar} == ${si}) throw std::runtime_error("Resets set each other without end at " + std::to_string(resetTime) + " s: " + memberTitle + "'s reset of ${cppStringText(stateName)} fired 100 times without time passing. A reset's new value must not make its own condition become true again.");`),
        `${indent}}`,
        `${indent}if (resets.notFinite && resets.culprit >= ${offsetExpr} && resets.culprit < ${offsetExpr} + arr${arrayIndex}_pairs.size() * ${stateNames.length}) {`,
        `${indent}    const std::size_t off = resets.culprit - ${offsetExpr};`,
        `${indent}    const auto& pair = arr${arrayIndex}_pairs[off / ${stateNames.length}];`,
        `${indent}    const std::size_t ${slotVar} = off % ${stateNames.length};`,
        `${indent}    const std::string memberTitle = ${memberNameExpr};`,
        ...stateNames.map((stateName, si) => `${indent}    if (${slotVar} == ${si}) throw std::runtime_error(memberTitle + "'s reset of ${cppStringText(stateName)} gave a value that is not a finite number at " + std::to_string(resetTime) + " s, so the run stopped there.");`),
        `${indent}}`
    ];
}

export function cppWholeResetLines(model, functions, { eventHook = false } = {}) {
    const resets = functions.resets ?? [];
    const patResets = functions.patternResets ?? [];
    if (!resets.length && !patResets.length) return [];
    const totalResetsCount = resets.length + patResets.reduce((sum, entry) => sum + entry.arrayPlan.activeCount * entry.slots.length, 0);
    const fnTotal = switchingCount(functions);
    const crossings = wholeCrossings(functions);
    const patCrossings = functions.patternCrossings ?? [];
    const anyCrossings = crossings.length > 0 || patCrossings.length > 0;
    const sharedRegularCrossings = new Set(crossings.map((c) => c.function)).size < crossings.length;
    const usePostFlipClear = sharedRegularCrossings || patCrossings.length > 0;
    const latchTexts = (entry) => new Map([...entry.latches].map(([key, value]) => [key, value.text]));
    const patLatchMap = (entry) => new Map([...entry.latches].map(([key, spec]) => [key, spec]));
    const resetArmingLine = functions.patternGroups?.length ? [
        '    switching.resetArming.clear();',
        `    switching.resetArming.insert(switching.resetArming.end(), { ${functions.map((fn) => (fn.reset ? 1 : 0)).join(', ')} });`,
        ...functions.patternGroups.map((g) => `    switching.resetArming.insert(switching.resetArming.end(), ${g.count}, ${g.isReset ? 1 : 0});`)
    ] : [`    switching.resetArming = { ${functions.map((fn) => (fn.reset ? 1 : 0)).join(', ')} };`];
    return [
        '    // Resets (docs/proposals/resetAtEvent.md): each reset\'s condition read from its comparisons\' latches, and its new value from its node\'s',
        '    // states just before the instant; applied at each event a step lands on, and at each global step\'s instant.',
        ...resetArmingLine,
        `    switching.overshoots.assign(${fnTotal}, 0.0);`,
        '    const auto resetHeldOf = [&](double, const std::vector<double>&, std::vector<unsigned char>& held) {',
        `        held.resize(${totalResetsCount});`,
        ...loopedLines(resets.map((entry, index) => ({ key: entry.reset.arrayId, lines: [`        held[${index}] = ${emitExpression(compileExpressionNode(entry.latched), latchTexts(entry), cppOperators)} ? 1 : 0;`] })), 'cpp'),
        ...patResets.flatMap(({ arrayIndex, arrayPlan, resetOffset, slots }) => [
            `        for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) {`,
            `            const auto& pair = arr${arrayIndex}_pairs[m];`,
            `            const std::size_t base = ${resetOffset} + m * ${slots.length};`,
            ...slots.map((slot, si) => {
                const syms = new Map([...slot.reset.symbols, ...patLatchMap(slot)]);
                const texts = patternSymbolTexts(syms, 'cpp', { arrayIndex, vector: 'switching.latches', doubleLiteral });
                return `            held[base + ${si}] = ${emitExpression(compileExpressionNode(slot.latched), texts, cppOperators)} ? 1 : 0;`;
            }),
            '        }'
        ]),
        '    };',
        '    const auto resetValuesOf = [&](double resetTime, const std::vector<double>& values, const std::vector<unsigned char>& firing, std::vector<double>& next) {',
        '        static_cast<void>(resetTime);',
        `        next.resize(${totalResetsCount});`,
        ...loopedLines(resets.map((entry, index) => {
            const value = emitExpression(compileExpressionNode(entry.reset.value), symbolTexts(entry.reset.symbols, 'cpp'), cppOperators);
            // A relationship's reads the whole vector just before the instant.
            if (entry.relationship) return { key: entry.reset.arrayId, lines: [`        if (firing[${index}]) { [[maybe_unused]] const std::vector<double>& snapshot = values; next[${index}] = ${value}; }`] };
            const seed = entry.plan.node.states.map((state) => `values[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
            return { key: null, lines: [`        if (firing[${index}]) { [[maybe_unused]] const double state[${entry.plan.node.states.length}] = { ${seed} }; next[${index}] = ${value}; }`] };
        }), 'cpp'),
        ...patResets.flatMap(({ arrayIndex, resetOffset, slots }) => [
            `        for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) {`,
            `            const auto& pair = arr${arrayIndex}_pairs[m];`,
            `            const std::size_t base = ${resetOffset} + m * ${slots.length};`,
            ...slots.map((slot, si) => {
                const texts = patternSymbolTexts(slot.reset.symbols, 'cpp', { arrayIndex, vector: 'values', time: 'reset', doubleLiteral });
                const val = emitExpression(compileExpressionNode(slot.reset.value), texts, cppOperators);
                return `            if (firing[base + ${si}]) next[base + ${si}] = ${val};`;
            }),
            '        }'
        ]),
        '    };',
        ...(patResets.length ? [
            '    static const std::vector<std::size_t> resetTargets = [&] {',
            `        std::vector<std::size_t> out = { ${resets.map((entry) => entry.globalIndex).join(', ')} };`,
            `        out.reserve(${totalResetsCount});`,
            ...patResets.flatMap(({ arrayIndex, slots }) => [
                `        for (const auto& pair : arr${arrayIndex}_pairs) {`,
                ...slots.map((slot) => `            out.push_back(arr${arrayIndex}_s_${slot.reset.targetTableIndex}[${slot.reset.role === 'source' ? 'pair.src' : 'pair.dst'}]);`),
                '        }'
            ]),
            '        return out;',
            '    }();',
            '    static const std::vector<unsigned char> resetCrosses = [&] {',
            `        std::vector<unsigned char> out = { ${resets.map((entry) => (entry.reset.crosses ? 1 : 0)).join(', ')} };`,
            ...patResets.map(({ arrayIndex, slots }) => `        for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) out.insert(out.end(), { ${slots.map((slot) => (slot.reset.crosses ? 1 : 0)).join(', ')} });`),
            '        return out;',
            '    }();',
            '    static const std::vector<unsigned char> resetAdds = [&] {',
            `        std::vector<unsigned char> out = { ${resets.map((entry) => (entry.reset.adds ? 1 : 0)).join(', ')} };`,
            ...patResets.map(({ arrayIndex, slots }) => `        for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) out.insert(out.end(), { ${slots.map((slot) => (slot.reset.adds ? 1 : 0)).join(', ')} });`),
            '        return out;',
            '    }();',
            ...(anyCrossings ? [
                '    static const std::vector<unsigned char> resetHasCrossing = [&] {',
                `        std::vector<unsigned char> out = { ${resets.map((entry) => (entry.reset.crossing ? 1 : 0)).join(', ')} };`,
                ...patResets.map(({ arrayIndex, slots }) => `        for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) out.insert(out.end(), { ${slots.map((slot) => (slot.reset.crossing ? 1 : 0)).join(', ')} });`),
                '        return out;',
                '    }();'
            ] : []),
            `    konjugate::integrators::Resets resets(resetHeldOf, resetValuesOf, resetTargets, resetCrosses, resetAdds${anyCrossings ? ', resetHasCrossing' : ''});`
        ] : [
            `    konjugate::integrators::Resets resets(resetHeldOf, resetValuesOf, std::vector<std::size_t>{ ${resets.map((entry) => entry.globalIndex).join(', ')} },`,
            `        std::vector<unsigned char>{ ${resets.map((entry) => (entry.reset.crosses ? 1 : 0)).join(', ')} }, std::vector<unsigned char>{ ${resets.map((entry) => (entry.reset.adds ? 1 : 0)).join(', ')} }${cppCrossingArgument(resets.map((entry) => entry.reset))});`
        ]),
        '    std::size_t resetsThisGlobalStep = 0;',
        ...cppWholeCrossingLines(functions, crossings),
        `    const auto applyWholeResets = [&](double resetTime, std::vector<double>& values${anyCrossings ? ', bool atEvent = false' : ''}) {`,
        ...(anyCrossings ? [
            '        // The crossings that happened along the flow at this event: a crossing function flipped here, in its reset\'s direction, unless it',
            '        // had been put exactly on zero (by a jump, or at the start), from which its leaving is no crossing.',
            '        if (atEvent && switching.lastFired == resetTime) {',
            ...(usePostFlipClear ? [
                `            std::vector<unsigned char> flippedNow(${fnTotal}, 0);`,
                '            for (const std::size_t fn : switching.lastFlipped) flippedNow[fn] = 1;',
                ...loopedLines(crossings.map(({ index, function: fn, direction }) => ({ key: resets[index].reset.arrayId, lines: [
                    `            if (flippedNow[${fn}]) resets.crossed[${index}] = !crossingZero[${fn}] && ${direction === 2 ? 'true' : direction === 1 ? `switching.latches[${fn}] != 0.0` : `switching.latches[${fn}] == 0.0`} ? 1 : 0;`
                ] })), 'cpp'),
                ...patCrossings.flatMap(({ arrayIndex, resetOffset, slotCount, slotIndex, crossingSpec, direction }) => {
                    const fnExpr = crossingSpec.shared
                        ? `arr${arrayIndex}_fn_${crossingSpec.groupIndex}[${crossingSpec.end === 'source' ? 'pair.src' : 'pair.dst'}]`
                        : `${crossingSpec.baseFn} + pair.member`;
                    const dirCond = direction === 2 ? 'true' : direction === 1 ? 'switching.latches[fn] != 0.0' : 'switching.latches[fn] == 0.0';
                    return [
                        `            for (std::size_t m = 0; m < arr${arrayIndex}_pairs.size(); ++m) {`,
                        `                const auto& pair = arr${arrayIndex}_pairs[m];`,
                        `                const std::size_t fn = ${fnExpr};`,
                        `                if (flippedNow[fn]) resets.crossed[${resetOffset} + m * ${slotCount} + ${slotIndex}] = !crossingZero[fn] && (${dirCond}) ? 1 : 0;`,
                        '            }'
                    ];
                }),
                '            for (const std::size_t fn : switching.lastFlipped) crossingZero[fn] = 0;'
            ] : loopedLines(crossings.map(({ index, function: fn, direction }) => ({ key: resets[index].reset.arrayId, lines: [
                `            if (std::find(switching.lastFlipped.begin(), switching.lastFlipped.end(), std::size_t{${fn}}) != switching.lastFlipped.end()) {`,
                `                resets.crossed[${index}] = !crossingZero[${fn}] && ${direction === 2 ? 'true' : direction === 1 ? `switching.latches[${fn}] != 0.0` : `switching.latches[${fn}] == 0.0`} ? 1 : 0;`,
                `                crossingZero[${fn}] = 0;`,
                '            }'
            ] })), 'cpp')),
            '        }'
        ] : []),
        '        const std::size_t before = resets.fired.size();',
        // Beside algebraic states, after each round the algebraic states found again from the states it left, before the conditions are read.
        `        const bool changed = resets.apply(resetTime, values, [&](double when, std::vector<double>& reached) { ${model.instant ? 'resolveConstraintsAfterJump(when, reached); ' : ''}switching.relatch(when, reached, true); });`,
        ...(anyCrossings ? ['        if (changed || !atEvent) resyncCrossings(resetTime, values);'] : []),
        '        resetsThisGlobalStep += resets.fired.size() - before;',
        '        resets.fired.clear();',
        ...loopedLines(resets.map((entry, index) => ({ key: entry.reset.arrayId, lines: [
            `        if (resets.endless && resets.culprit == ${index}) throw std::runtime_error(${resetMessages(entry.reset).endless('resetTime', 'cpp')});`,
            `        if (resets.notFinite && resets.culprit == ${index}) throw std::runtime_error(${resetMessages(entry.reset).notFinite('resetTime', 'cpp')});`
        ] })), 'cpp'),
        ...patResets.flatMap(({ arrayIndex, arrayPlan, resetOffset, slots }) => emitPatternMemberCheckCpp(arrayPlan, arrayIndex, resetOffset, 'slot', 'pair.member', slots.map((s) => s.reset.stateName), '        ')),
        '        if (switching.chattering && resetsThisGlobalStep) throw std::runtime_error("Resets fired without end within one global step, ending at " + std::to_string(resetTime) + " s: the model asks for infinitely many resets in a finite time. Give it a way to come to rest.");',
        '        return changed;',
        '    };',
        // Beside algebraic states the hook at an event finds them there first (cppInstantEventHookLines, written after these).
        ...(eventHook ? [] : [
            '    // At an event a step landed on: what the landed state reads of the conditions that flipped there is part of the event, then the resets.',
            '    const auto applyEventResets = [&](double resetTime, std::vector<double>& values) {',
            '        switching.landed(resetTime, values);',
            `        return applyWholeResets(resetTime, values${anyCrossings ? ', true' : ''});`,
            '    };',
            '    ResettingEvents<decltype(switching), decltype(applyEventResets)> resetting{switching, applyEventResets};'
        ])
    ];
}

// The crossings among a whole-model method's resets, each { index (its place in the resets), function, direction }.
export function wholeCrossings(functions) {
    return (functions.resets ?? []).map((entry, index) => ({ index, function: entry.crossingFunction, direction: entry.reset.crossing?.direction })).filter((entry) => entry.function !== null && entry.function !== undefined);
}

// Under a whole-model method, with crossings: which crossing functions were put exactly on zero (by a jump, or at the start), so their
// leaving it is not counted; and resyncCrossings, which after an instant's jumps reads each crossing function as it now is, without counting
// it, unless it is still within rounding of the event that latched it (as the engine's resyncCrossings).
function cppWholeCrossingLines(functions, crossings) {
    const patCrossings = functions.patternCrossings ?? [];
    if (!crossings.length && !patCrossings.length) return [];
    const fnTotal = switchingCount(functions);
    const uniqueFns = [...new Set(crossings.map((entry) => entry.function))];
    const uniqueGroupIndexes = [...new Set(patCrossings.map((entry) => entry.crossingGroupIndex))];
    const groupLoopLines = uniqueGroupIndexes.flatMap((groupIdx) => {
        const g = functions.patternGroups[groupIdx];
        if (!g) return [];
        return [
            `        for (std::size_t function = ${g.baseFn}; function < ${g.baseFn + g.count}; ++function) {`,
            '            if (!switching.armed[function] && std::abs(g[function]) <= 2.0 * switching.overshoots[function]) continue;',
            '            if (g[function] == 0.0) { crossingZero[function] = 1; continue; }',
            '            const double latch = g[function] >= 0.0 ? 1.0 : 0.0;',
            '            if (switching.latches[function] != latch) {',
            '                switching.latches[function] = latch;',
            '                switching.armed[function] = std::abs(g[function]) > 2.0 * switching.overshoots[function] ? 1 : 0;',
            '            }',
            '        }'
        ];
    });
    return [
        `    std::vector<unsigned char> crossingZero(${fnTotal}, 0);`,
        '    const auto resyncCrossings = [&](double resetTime, const std::vector<double>& values) {',
        `        std::vector<double> g(${fnTotal}, 0.0);`,
        '        switching.evaluate(resetTime, values, g);',
        ...(uniqueFns.length ? [
            `        for (const std::size_t function : { ${uniqueFns.map((fn) => `std::size_t{${fn}}`).join(', ')} }) {`,
            '            if (!switching.armed[function] && std::abs(g[function]) <= 2.0 * switching.overshoots[function]) continue;',
            '            if (g[function] == 0.0) {',
            '                crossingZero[function] = 1;',
            '                continue;',
            '            }',
            '            const double latch = g[function] >= 0.0 ? 1.0 : 0.0;',
            '            if (switching.latches[function] != latch) {',
            '                switching.latches[function] = latch;',
            '                switching.armed[function] = std::abs(g[function]) > 2.0 * switching.overshoots[function] ? 1 : 0;',
            '            }',
            '        }'
        ] : []),
        ...groupLoopLines,
        '    };'
    ];
}

function pythonWholeCrossingLines(functions, crossings) {
    const patCrossings = functions.patternCrossings ?? [];
    if (!crossings.length && !patCrossings.length) return [];
    const fnTotal = switchingCount(functions);
    const uniqueFns = [...new Set(crossings.map((entry) => entry.function))];
    const uniqueGroupIndexes = [...new Set(patCrossings.map((entry) => entry.crossingGroupIndex))];
    const groupLoopLines = uniqueGroupIndexes.flatMap((groupIdx) => {
        const g = functions.patternGroups[groupIdx];
        if (!g) return [];
        return [
            `        for function in range(${g.baseFn}, ${g.baseFn + g.count}):`,
            '            if not switching.armed[function] and abs(g[function]) <= 2.0 * switching.overshoots[function]:',
            '                continue',
            '            if g[function] == 0.0:',
            '                crossing_zero[function] = 1',
            '                continue',
            '            latch = 1.0 if g[function] >= 0.0 else 0.0',
            '            if switching.latches[function] != latch:',
            '                switching.latches[function] = latch',
            '                switching.armed[function] = abs(g[function]) > 2.0 * switching.overshoots[function]'
        ];
    });
    return [
        `    crossing_zero = [0] * ${fnTotal}`,
        '',
        '    def resync_crossings(reset_time, values):',
        `        g = [0.0] * ${fnTotal}`,
        '        switching.evaluate(reset_time, values, g)',
        ...(uniqueFns.length ? [
            `        for function in [${uniqueFns.join(', ')}]:`,
            '            if not switching.armed[function] and abs(g[function]) <= 2.0 * switching.overshoots[function]:',
            '                continue',
            '            if g[function] == 0.0:',
            '                crossing_zero[function] = 1',
            '                continue',
            '            latch = 1.0 if g[function] >= 0.0 else 0.0',
            '            if switching.latches[function] != latch:',
            '                switching.latches[function] = latch',
            '                switching.armed[function] = abs(g[function]) > 2.0 * switching.overshoots[function]'
        ] : []),
        ...groupLoopLines,
        ''
    ];
}

// The events a whole-model method is given when the model has resets, as the engine's ResettingEvents (engine/src/simulationRunner.cpp).
const resettingEventsCpp = `// The events a whole-model method is given when the model has resets (docs/proposals/resetAtEvent.md): the switching conditions', and after
// a step that landed on an event is accepted, the resets that fire there, applied to the states.
template <typename Inner, typename Reset>
struct ResettingEvents {
    Inner& inner;
    Reset& onReset;
    const std::vector<double>& latches = inner.latches;
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) { inner.fire(time); }
    // Programs advanced after each step the method accepts, when the inner events advance them.
    bool accepted(double time, double step, const std::vector<double>& states) requires requires(Inner& events) { events.accepted(time, step, states); } {
        return static_cast<bool>(inner.accepted(time, step, states));
    }
    bool reset(double time, std::vector<double>& states) { return onReset(time, states); }
};
`;

// ---- graph build: mirrors engine/src/executionPlan.cpp's compileExecutionPlan exactly enough to
// reproduce its numerics, without needing any of its parallel-execution/checkpoint machinery. ----

// How proceeding is said when code export cannot write a node's Updates (FMI review #3): what to switch, and that it changes timing.
const toSettle = (node) => messagePart('codeExport.toSettle', { node });
const toOncePerStep = (node) => messagePart('codeExport.toOncePerStep', { node });

// A model that says its kinds, as code export writes it (docs/proposals/ratesAndUpdates.md): every Update's terms set its value; a node
// that settles its Updates within the step is written as a file that says no kind runs (each node settling, in its own block); a node
// that works them out once per step (the default) has its Updates worked out together after every node has stepped, as the engine's
// applyUpdates does, from the Rates the step reached, the Updates as they were at its start and the step's end time, each the sum of
// what sets it -- its own terms, and a relationship's single equation, negated at the far end of a two-way one. Returns { nodes (kinds
// taken off), onceNodeIds, settleUpdateIds }, or throws saying why and how to proceed: an Update reading itself in a node that settles,
// and a relationship's single equation setting the value of a settling node's Update.
function exportKinds(nodes, edges) {
    const reaching = termsReachingStates(nodes, edges);
    const kinds = stateKinds(nodes, edges);
    const isUpdate = (stateId) => kinds.get(Number(stateId))?.kind === 'update';
    const names = new Map();
    const ownerOf = new Map();
    for (const node of nodes) for (const state of node.states ?? []) {
        names.set(Number(state.id), `${node.name} · ${state.name ?? state.symbol}`);
        ownerOf.set(Number(state.id), node);
    }
    const copies = structuredClone(nodes);
    const onceNodeIds = new Set();
    const settleUpdateIds = new Set();
    for (const node of copies) {
        const settles = node.updates === 'settle';
        const holdsUpdate = (node.states ?? []).some((state) => isUpdate(state.id) && (reaching.get(Number(state.id)) ?? []).length > 0);
        if (holdsUpdate && !settles) onceNodeIds.add(node.id);
        for (const state of node.states ?? []) if (settles && isUpdate(state.id)) settleUpdateIds.add(Number(state.id));
        for (const term of node.sourceTerms ?? []) {
            const stateId = sourceTermStateId(node, term);
            if (!isUpdate(stateId)) continue;
            term.setsValue = true;
            const reads = (term.expressionModel?.bindings ?? []).some((binding) => binding.kind === 'state' && Number(binding.stateId) === Number(stateId));
            // A node solving its rings at once finds one reading itself by Newton (solvedUpdateRings).
            if (reads && settles && node.numerics?.settleRings !== 'solve') {
                throw new LocalizedError('codeExport.readsItself', { state: names.get(Number(stateId)), then: toOncePerStep(node.name) });
            }
        }
        for (const state of node.states ?? []) delete state.kind;
        // Its rings' limit, kept for their Newton solve (solvedUpdateRings) once the file's kinds are taken away.
        if (settles && node.numerics?.settleRings === 'solve' && node.updatesLimit !== undefined) node.settleRingLimit = node.updatesLimit;
        delete node.updates;
        delete node.updatesLimit;
    }
    for (const [stateId, terms] of reaching) {
        if (!isUpdate(stateId)) continue;
        const node = ownerOf.get(stateId);
        const single = terms.find((term) => term.type === 'relationship' && term.outputIndex === undefined && !term.off);
        if (single && node?.updates === 'settle') {
            const edge = edges.find((candidate) => candidate.id === single.edgeId);
            throw new LocalizedError('codeExport.singleEquationSets', { name: edge?.name ?? single.edgeId, state: names.get(stateId), then: toOncePerStep(node.name) });
        }
    }
    return { nodes: copies, onceNodeIds, settleUpdateIds };
}


function unpackedMatchesRecord(record, unpackedEdges) {
    const def = record.definition ?? {};
    if (def.enabled === false) return unpackedEdges.length === 0;
    const detached = new Set(record.detached ?? []);
    const defParams = def.parameters ?? [];
    const defResets = def.resets ?? [];
    const perMemberParams = record.perMember?.parameters ?? {};
    const perMemberNames = record.perMember?.names ?? null;
    const defEqCanon = def.equationModel?.mathJson != null ? canonicalJson(def.equationModel.mathJson) : '';
    const resetCanon = defResets.map((reset) => ({
        fires: reset.fires ?? null,
        role: reset.role ?? null,
        when: canonicalJson(reset.when?.mathJson ?? null),
        value: canonicalJson(reset.value?.mathJson ?? null),
        params: reset.parameters ?? []
    }));
    let cursor = 0;
    for (const member of arrayMembers(record)) {
        if (detached.has(member.id)) continue;
        if (cursor >= unpackedEdges.length) return false;
        const edge = unpackedEdges[cursor++];
        if (edge.id !== member.id) return false;
        if ((edge.enabled !== false) !== (def.enabled !== false)) return false;
        if (edge.directionality !== def.directionality) return false;
        if (perMemberNames && edge.name !== perMemberNames[member.index]) return false;
        const edgeParams = edge.parameters ?? [];
        if (edgeParams.length !== defParams.length) return false;
        for (let i = 0; i < defParams.length; ++i) {
            const dp = defParams[i];
            const ep = edgeParams[i];
            const expectedVal = dp.symbol in perMemberParams ? perMemberParams[dp.symbol][member.index] : dp.value;
            if (ep.symbol !== dp.symbol || !Object.is(ep.value, expectedVal) || ep.scheduleKey !== dp.scheduleKey) return false;
        }
        const edgeEqCanon = edge.equationModel?.mathJson != null ? canonicalJson(edge.equationModel.mathJson) : '';
        if (edgeEqCanon !== defEqCanon) return false;
        const edgeResets = edge.resets ?? [];
        if (edgeResets.length !== resetCanon.length) return false;
        for (let i = 0; i < resetCanon.length; ++i) {
            const dr = resetCanon[i];
            const er = edgeResets[i];
            if ((er.fires ?? null) !== dr.fires || (er.role ?? null) !== dr.role) return false;
            if (canonicalJson(er.when?.mathJson ?? null) !== dr.when || canonicalJson(er.value?.mathJson ?? null) !== dr.value) return false;
            const eParams = er.parameters ?? [];
            if (eParams.length !== dr.params.length) return false;
            for (let j = 0; j < dr.params.length; ++j) {
                if (!Object.is(eParams[j].value, dr.params[j].value) || eParams[j].scheduleKey !== dr.params[j].scheduleKey) return false;
            }
        }
    }
    return cursor === unpackedEdges.length;
}

// The places of the nodes whose members add to node `nodePos`'s term (a directed array's only where the node is the output's end), in the
// pattern's order: from the node's table of members, or worked out from its place.
function patternPartners(arrayPlan, nodePos, template) {
    const directed = template.directionality === 'directed';
    if (arrayPlan.nodeMembers) {
        return [...new Set(arrayPlan.nodeMembers[nodePos].filter(([, , , isTarget]) => !directed || (isTarget ? 'target' : 'source') === template.outputRole).map(([place]) => place))];
    }
    const count = arrayPlan.nodes.length;
    const before = Array.from({ length: nodePos }, (_, place) => place);
    const after = Array.from({ length: count - nodePos - 1 }, (_, place) => nodePos + 1 + place);
    if (arrayPlan.ordered || !directed) return [...before, ...after];
    return template.outputRole === 'target' ? before : after;
}

// Node `nodePos`'s members that add to its term, in the pattern's order, each [the other end's place, the member's index, its index among
// the active members, 1 when the node is the member's target].
function patternEntries(arrayPlan, nodePos, template) {
    const directed = template.directionality === 'directed';
    const adds = (isTarget) => !directed || (isTarget ? 'target' : 'source') === template.outputRole;
    if (arrayPlan.nodeMembers) return arrayPlan.nodeMembers[nodePos].filter((entry) => adds(entry[3]));
    const count = arrayPlan.nodes.length;
    const index = arrayPlan.ordered ? (i, j) => i * (count - 1) + (j < i ? j : j - 1) : (i, j) => i * count - (i * (i + 1)) / 2 + (j - i - 1);
    const entries = [];
    for (let other = 0; other < count; ++other) {
        if (other === nodePos) continue;
        if (arrayPlan.ordered || other < nodePos) { if (adds(1)) entries.push([other, index(other, nodePos), index(other, nodePos), 1]); }
        if (arrayPlan.ordered || other > nodePos) { if (adds(0)) entries.push([other, index(nodePos, other), index(nodePos, other), 0]); }
    }
    return entries.sort((left, right) => left[1] - right[1]);
}

// Whether every node of an array has the same unit for each state its program reads or sets: the program's ports are converted once for
// all of its members.
function programArrayUnitsAgree(record, nodeById) {
    const implementation = record.definition?.implementation ?? {};
    const symbols = new Set([...(implementation.bindings ?? []).map((binding) => binding.stateId), implementation.output?.stateId]
        .map((stateId) => (typeof stateId === 'string' ? /^(?:source|target)\.(.+)$/.exec(stateId)?.[1] : null)).filter(Boolean));
    const ids = record.members.pattern === 'pairs' ? record.members.pairs.flat().filter((id) => id != null) : record.members.nodes?.list ?? [];
    for (const symbol of symbols) {
        const units = new Set(ids.map((id) => nodeById.get(id)?.states.find((state) => state.symbol === symbol)).filter(Boolean).map((state) => state.unit ?? ''));
        if (units.size > 1) return false;
    }
    return true;
}

function buildPatternArrayPlan(record, rawRecord, arrayIndex, ctx) {
    const { nodeById, nodePlanById, nodePlans, stateRecord, disabledNodeIds, saidKinds, updateStateIds, options, schedules } = ctx;
    const def = record.definition ?? {};
    const ordered = record.members.pattern === 'orderedPairs';
    // A list of pairs (pattern "pairs"): its nodes in the order the pairs first name them, and each pair as the places of its two (null for a
    // pair with a hole, a member skipped with its index counted), written as a table the exported code reads.
    const listed = record.members.pattern === 'pairs';
    const rawList = listed ? [...new Set(record.members.pairs.flat().filter((id) => id != null))] : record.members.nodes.list;
    const placeOf = new Map(rawList.map((id, place) => [id, place]));
    const pairTable = listed ? record.members.pairs.map(([source, target]) => (source == null || target == null ? null : [placeOf.get(source), placeOf.get(target)])) : null;
    // Every member in the pattern's order, as its two places and its index (holes included, for the index to count them).
    const forEachMember = (visit) => {
        if (listed) {
            pairTable.forEach((pair, index) => visit(pair ? pair[0] : -1, pair ? pair[1] : -1, index));
            return;
        }
        let index = 0;
        for (let i = 0; i < rawList.length; ++i) {
            for (let j = ordered ? 0 : i + 1; j < rawList.length; ++j) {
                if (i === j) continue;
                visit(i, j, index++);
            }
        }
    };
    const rawNodes = rawList.map((id, placeZero) => {
        const node = id != null ? nodeById.get(id) ?? null : null;
        const plan = node ? nodePlanById.get(id) ?? null : null;
        return {
            place: placeZero + 1,
            nodeId: id,
            node,
            plan,
            nodeIndex: plan ? nodePlans.indexOf(plan) : -1,
            enabled: Boolean(node && plan && !disabledNodeIds.has(id))
        };
    });
    const allEnabled = rawNodes.every((entry) => entry.enabled);
    const detachedSet = new Set(record.detached ?? []);
    const detachedIndicesSet = new Set();
    if (detachedSet.size > 0 && Array.isArray(record.memberIds?.list)) {
        record.memberIds.list.forEach((id, index) => { if (detachedSet.has(id)) detachedIndicesSet.add(index); });
    } else if (detachedSet.size > 0 && record.memberIds) {
        const { first, step } = record.memberIds;
        const total = memberCount(record.members);
        for (const id of detachedSet) {
            const idx = (id - first) / step;
            if (Number.isInteger(idx) && idx >= 0 && idx < total) detachedIndicesSet.add(idx);
        }
    }
    const detachedIndices = [...detachedIndicesSet].sort((a, b) => a - b);
    let activeCount = 0;
    // The members that run, by index in the pattern's order: kept only for an FMU keeping columns of the members' own parameters, whose
    // resets meet each member's parameters member by member (fmiCodeGen.mjs, assignValueReferences).
    const activeMemberIndices = [];
    const usedAnyMask = new Array(rawNodes.length).fill(false);
    // Each node's members in the pattern's order, as [the other end's place, the member's index, its index among the active members, 1
    // when the node is the member's target]: what a node's term reads under a list of pairs.
    // Made only where a node's members cannot be worked out from its place: a list of pairs, a member detached, a node disabled, or values
    // of each member's own.
    // In an FMU, each parameter of the members' own (an id "member+k" of the definition's, not shared, not scheduled) is a column the FMU
    // keeps, one FMI variable a member, as the expanded model's relationships have them (fmiCodeGen.mjs, assignValueReferences).
    const ownParameters = options.fmu
        ? (rawRecord?.definition?.parameters ?? []).filter((p) => typeof p.id === 'string' && /^member\+[1-9][0-9]*$/.test(p.id) && p.sharedParameterId == null && p.schedule == null)
        : [];
    // A program's members are each an instance of their own, started and advanced member by member, read through the table too.
    const tables = listed || detachedIndicesSet.size > 0 || !allEnabled || Object.keys(record.perMember?.parameters ?? {}).length > 0 || ownParameters.length > 0
        || Boolean(def.implementation);
    const nodeMembers = tables ? rawNodes.map(() => []) : null;
    // Which nodes are a member's source, and which a target: in a list of pairs, a node only ever at one end need not have the other
    // end's states (a neuron counted on a counter node, say).
    const atEnd = { source: rawNodes.map(() => false), target: rawNodes.map(() => false) };
    forEachMember((i, j, index) => {
        if (i < 0 || detachedIndicesSet.has(index) || !rawNodes[i].enabled || !rawNodes[j].enabled) return;
        if (tables) {
            nodeMembers[i].push([j, index, activeCount, 0]);
            nodeMembers[j].push([i, index, activeCount, 1]);
        }
        ++activeCount;
        if (ownParameters.length) activeMemberIndices.push(index);
        usedAnyMask[i] = true;
        usedAnyMask[j] = true;
        atEnd.source[i] = true;
        atEnd.target[j] = true;
    });

    const stateTables = [];
    const stateTableKeys = new Map();
    const registerStateTable = (stateRef) => {
        const match = typeof stateRef === 'string' ? /^(source|target)\.(.+)$/.exec(stateRef) : null;
        if (!match) return { fixed: true, globalIndex: stateRecord.get(stateRef)?.globalIndex };
        const end = match[1];
        const symbol = match[2];
        const globals = [];
        const locals = [];
        let unit;
        for (const entry of rawNodes) {
            if (!entry.enabled) {
                globals.push(-1);
                locals.push(undefined);
                continue;
            }
            const state = entry.node.states.find((s) => s.symbol === symbol);
            const rec = state ? stateRecord.get(state.id) : null;
            if (!rec && !atEnd[end][rawNodes.indexOf(entry)]) {
                globals.push(-1);
                locals.push(undefined);
                continue;
            }
            if (!rec) throw new Error(`Relationship array "${record.name}" reads state "${symbol}" missing on node "${entry.node.name}".`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            globals.push(rec.globalIndex);
            locals.push(entry.plan.localIndexByStateId.get(state.id));
            unit ??= state.unit ?? '';
        }
        const key = globals.join(',');
        let tableIndex = stateTableKeys.get(key);
        if (tableIndex === undefined) {
            tableIndex = stateTables.length;
            stateTables.push(globals);
            stateTableKeys.set(key, tableIndex);
        }
        // The state's unit, the same on every node (a program's array whose nodes differ in it is written out: programArrayUnitsAgree).
        return { fixed: false, end, tableIndex, localByNode: locals, unit: unit ?? '' };
    };

    const perMemberColumns = [];
    const perMemberColBySymbol = new Map();
    const perMemberParams = record.perMember?.parameters ?? {};
    for (const [symbol, values] of Object.entries(perMemberParams)) {
        const colIndex = perMemberColumns.length;
        perMemberColumns.push({ symbol, values });
        perMemberColBySymbol.set(symbol, colIndex);
    }
    if (ownParameters.length) {
        const total = memberCount(record.members);
        for (const parameter of ownParameters) {
            if (!perMemberColBySymbol.has(parameter.symbol)) {
                perMemberColBySymbol.set(parameter.symbol, perMemberColumns.length);
                perMemberColumns.push({ symbol: parameter.symbol, values: Array(total).fill(Number(parameter.value ?? 0)) });
            }
            const colIndex = perMemberColBySymbol.get(parameter.symbol);
            // The parameter the column is, and the member it belongs to: member k's is its id plus the offset, as expandMember gives it.
            perMemberColumns[colIndex].own = {
                offset: Number(/^member\+([1-9][0-9]*)$/.exec(parameter.id)[1]), symbol: parameter.symbol, unit: parameter.unit ?? '',
                live: parameter.mode === 'live', storage: `arrayParameter_${arrayIndex}_${colIndex}_`
            };
        }
    }

    const buildTemplateSymbols = (bindings, parameters, time, rawParameters = []) => {
        const rawBySymbol = new Map((rawParameters ?? []).map((p) => [p.symbol, p]));
        const paramById = new Map((parameters ?? []).map((p) => {
            const idKey = typeof p.id === 'string' ? `${record.id}:${p.id}` : p.id;
            const raw = rawBySymbol.get(p.symbol);
            return [p.id, { ...p, id: idKey, ...(raw?.sharedParameterId != null ? { sharedParameterId: raw.sharedParameterId } : {}) }];
        }));
        const paramBySymbol = new Map((parameters ?? []).map((p) => [p.symbol, paramById.get(p.id)]));
        const symbols = new Map();
        for (const binding of bindings ?? []) {
            if (binding.kind === 'time') {
                symbols.set(binding.symbol, { time, comment: 'simulation time', unit: 's' });
            } else if (binding.kind === 'parameter') {
                const param = paramById.get(binding.parameterId) ?? paramBySymbol.get(binding.symbol);
                if (!param) throw new Error(`Relationship array "${record.name}" has an unresolved parameter binding.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
                if (perMemberColBySymbol.has(param.symbol)) {
                    symbols.set(binding.symbol, { kind: 'perMemberParam', colIndex: perMemberColBySymbol.get(param.symbol), parameter: param, unit: param.unit ?? '' });
                } else {
                    symbols.set(binding.symbol, { ...parameterSymbol(param, time, schedules), parameter: param, unit: param.unit ?? '' });
                }
            } else {
                const resolved = registerStateTable(binding.stateId);
                if (resolved.fixed) {
                    const rec = stateRecord.get(binding.stateId);
                    if (!rec) throw new Error(`Relationship array "${record.name}" reads a disabled or missing state.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
                    symbols.set(binding.symbol, { text: `snapshot[${rec.globalIndex}]`, globalIndex: rec.globalIndex, unit: rec.state.unit ?? '' });
                } else {
                    symbols.set(binding.symbol, { kind: 'nodeState', end: resolved.end, tableIndex: resolved.tableIndex, localByNode: resolved.localByNode, unit: resolved.unit,
                        comment: String(binding.stateId) });
                }
            }
        }
        return symbols;
    };

    const rawDef = rawRecord?.definition ?? {};
    const resets = (def.resets ?? []).map((reset, slotIndex) => {
        const rawReset = rawDef.resets?.[slotIndex];
        const symbols = buildTemplateSymbols(reset.bindings ?? [], def.parameters ?? [], 'reset', rawDef.parameters ?? []);
        const role = reset.role ?? (/^(source|target)\./.exec(reset.stateId ?? '')?.[1] ?? 'target');
        const stateSymbol = reset.state ?? (/^(?:source|target)\.(.+)$/.exec(reset.stateId ?? '')?.[1] ?? null);
        // The first enabled node with the state: in a list of pairs, a node at the other end only (a neuron counted on a counter) has not.
        const firstActive = rawNodes.find((entry) => entry.enabled && entry.node.states.some((s) => s.symbol === stateSymbol)) ?? rawNodes.find((entry) => entry.enabled);
        const targetState = stateSymbol && firstActive ? firstActive.node.states.find((s) => s.symbol === stateSymbol) : null;
        if (!targetState) throw new Error(`A reset of relationship array "${record.name}" sets a state missing from its nodes.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        const targetTable = registerStateTable(`${role}.${targetState.symbol}`);
        const targetSym = (reset.bindings ?? []).find((b) => b.kind === 'state' && (b.stateId === reset.stateId || b.stateId === `${role}.${targetState.symbol}`))?.symbol;
        const kick = resetKickTerm(reset.value.mathJson, targetSym);
        const { crossing, guard } = splitResetCrossing(reset.when.mathJson);
        if (options.wholeModel && options.fmu && !options.modelExchange) throw new LocalizedError('codeExport.relationshipResets', { name: record.name });
        return {
            slotIndex, role, stateName: targetState.name ?? '', targetTableIndex: targetTable.tableIndex,
            crosses: reset.fires === 'crosses', adds: kick !== null, condition: guard, crossing,
            value: kick ?? reset.value.mathJson, symbols, rawReset
        };
    });

    const hasEquation = !relationshipResetsOnly(def) && activeCount > 0;
    let equationTemplate = null;
    if (hasEquation && def.implementation) {
        // A program (in the current format): its bindings by key, as the expanded model's relationships bind them; one instance a member,
        // kept by the array (programEntries).
        const output = def.implementation.output ?? {};
        const outMatch = typeof output.stateId === 'string' ? /^(source|target)\.(.+)$/.exec(output.stateId) : null;
        const bindings = (def.implementation.bindings ?? []).map((binding) => ({ ...binding, symbol: binding.key }));
        equationTemplate = {
            directionality: def.directionality ?? 'directed',
            outputRole: output.role ?? outMatch?.[1] ?? 'target',
            outputSymbol: outMatch?.[2] ?? rawNodes.find((entry) => entry.enabled)?.node.states[0]?.symbol,
            mathJson: null,
            program: true,
            seed: def.implementation.seed ?? 0,
            symbols: buildTemplateSymbols(bindings, def.parameters ?? [], 'start', rawDef.parameters ?? [])
        };
    } else if (hasEquation) {
        const outRef = def.equationModel?.output?.stateId;
        const outMatch = typeof outRef === 'string' ? /^(source|target)\.(.+)$/.exec(outRef) : null;
        const outputRole = def.equationModel?.output?.role ?? outMatch?.[1] ?? 'target';
        const firstActive = rawNodes.find((entry) => entry.enabled);
        const outputSymbol = outMatch?.[2] ?? def.equationModel?.output?.symbol ?? firstActive?.node.states[0]?.symbol;
        const symbols = buildTemplateSymbols(def.equationModel.bindings ?? [], def.parameters ?? [], 'start', rawDef.parameters ?? []);
        equationTemplate = {
            directionality: def.directionality ?? 'directed',
            outputRole,
            outputSymbol,
            mathJson: def.equationModel.mathJson,
            symbols
        };
        if (saidKinds) {
            for (const entry of rawNodes) {
                if (!entry.enabled) continue;
                const st = entry.node.states.find((s) => s.symbol === outputSymbol);
                if (st && updateStateIds.has(Number(st.id))) {
                    throw new LocalizedError('codeExport.farEndUpdate', { name: record.name, node: entry.node.name, then: toOncePerStep(entry.node.name) });
                }
            }
        }
    }

    return {
        id: record.id,
        name: record.name,
        rawDefinition: def,
        pattern: record.members.pattern,
        ordered,
        pairTable,
        nodeMembers,
        nodes: rawNodes,
        allEnabled,
        detachedIndices,
        activeCount,
        usedAnyMask,
        stateTables,
        perMemberColumns,
        // Every member's name in the names column, a member without one of its own named as the engine names it (arrayMemberName), so the
        // exported program never works a name out; an index that is not a member (detached, at a hole) is never named, and is written empty.
        memberIds: record.memberIds,
        activeMemberIndices,
        perMemberNames: record.perMember?.names
            ? (record.perMember.names.includes(null)
                ? (() => {
                    const filled = record.perMember.names.map(() => '');
                    for (const member of arrayMembers(record)) filled[member.index] = arrayMemberName(record, member);
                    return filled;
                })()
                : record.perMember.names)
            : null,
        hasEquation,
        equationTemplate,
        resets,
        hasTwoEndedSwitching: false
    };
}

// `options.wholeModel`: the model is run by a whole-model method, under which a node's integration does not apply. `options.modelExchange`
// (with `fmu`): a Model Exchange FMU, whose host integrates the whole model and sees the resets' instants (src/fmiModelExchangeCodeGen.mjs).
// An algebraic or found state's name as the engine says it in its findings ("Junction's v").
function instantStateLabel(node, stateId) {
    const state = (node?.states ?? []).find((entry) => Number(entry.id) === Number(stateId));
    return `${node?.name ?? '?'}'s ${state?.symbol ?? state?.name ?? '?'}`;
}

export function buildModel(sourceDocument, options = {}) {
    // Standalone programs have no runtime notion of sharing: bake each link to its shared value.
    const document = { ...resolveSharedParameters(sourceDocument) };
    // Algebraic states (balances) and found states (docs/proposals/algebraicConstraints.md): their ids, as the file says them, before its kinds
    // are taken away; the sentinel relationships that make released versions refuse such a file are not part of the model.
    document.edges = (document.edges ?? []).filter((edge) => edge?.sentinel === undefined);
    const instantIds = new Set();
    const foundIds = new Set();
    for (const [stateId, entry] of stateKinds(document.nodes ?? [], document.edges)) {
        if (entry?.kind === 'algebraic' || entry?.kind === 'found') instantIds.add(Number(stateId));
        if (entry?.kind === 'found') foundIds.add(Number(stateId));
    }
    if (instantIds.size || [...(document.nodes ?? []), ...document.edges].some((owner) => conditionsOf(owner).length)) {
        refuseUnmatchedConditions((document.nodes ?? []).filter((node) => node.enabled !== false), document.edges);
    }
    // Rates and Updates (docs/proposals/ratesAndUpdates.md): the exported loop works values out as a file that says no kind
    // runs, settling every node, so a file that says its kinds is written as that file, and refused when it means something
    // else (an Update worked out once per step, a relationship's single equation setting a value, an Update reading itself).
    // The Update states, as the file says them, before its kinds are taken away: a node's program in the current format sets one at the
    // update instant rather than adding a rate to it (docs/proposals/programSdkV2.md).
    const updateStateIds = new Set();
    let onceNodeIds = new Set();
    let settleUpdateIds = new Set();
    const saidKinds = saysKinds(document.nodes ?? []);
    if (saidKinds) {
        for (const [stateId, entry] of stateKinds(document.nodes ?? [], document.edges ?? [])) if (entry?.kind === 'update') updateStateIds.add(Number(stateId));
        ({ nodes: document.nodes, onceNodeIds, settleUpdateIds } = exportKinds(document.nodes ?? [], document.edges ?? []));
    }
    const enabledNodes = (document.nodes ?? []).filter((node) => node.enabled !== false);
    const disabledNodeIds = new Set((document.nodes ?? []).filter((node) => node.enabled === false).map((node) => node.id));
    const stateOwnerNodeId = new Map();
    const stateRecord = new Map();
    let globalIndex = 0;
    for (const node of enabledNodes) {
        node.states.forEach((state, localIndex) => {
            stateOwnerNodeId.set(state.id, node.id);
            stateRecord.set(state.id, { node, state, globalIndex, localIndex });
            globalIndex += 1;
        });
    }
    const nodeById = new Map(enabledNodes.map((node) => [node.id, node]));
    const nodePlans = enabledNodes.map((node) => ({
        node,
        localIndexByStateId: new Map(node.states.map((state, index) => [state.id, index])),
        substeps: node.numerics?.substepsPerGlobalStep ?? 1,
        contributions: [],
        // setsValue source terms (Updates): held through the step's substeps, then worked out and
        // written directly once after it, never integrated (see applyUpdates in engine/src/executionPlan.cpp).
        algebraic: [],
        // A node that works its Updates out once per step (exportKinds): what sets them, its own terms and relationships', worked out
        // together after every node has stepped (cppOncePerStepLines).
        updatesOncePerStep: onceNodeIds.has(node.id),
        oncePerStep: [],
        nodeProvider: null
    }));
    const nodePlanById = new Map(nodePlans.map((plan) => [plan.node.id, plan]));
    const stateOwnerNodeIndex = [];
    for (const [nodeIdx, plan] of nodePlans.entries()) {
        for (const state of plan.node.states) stateOwnerNodeIndex[stateRecord.get(state.id).globalIndex] = nodeIdx;
    }
    // Stored parameter schedules, one table per shared parameter however many parameters link to it.
    const schedules = { list: [], byKey: new Map() };
    // A fitted node program's values set into its Update states at the run's start, as the engine sets them (src/fittedLowering.mjs marks
    // each lowered part with its place in the engine's order).
    const fittedStarts = [];
    const fittedStart = (order, task) => {
        if (Number.isInteger(order)) fittedStarts.push({ order, task });
        return task;
    };

    for (const plan of nodePlans) {
        for (const term of plan.node.sourceTerms ?? []) {
            const programmable = term.implementation != null;
            (term.setsValue === true ? (plan.updatesOncePerStep ? plan.oncePerStep : plan.algebraic) : plan.contributions).push(fittedStart(term.fittedStart, buildContribution({
                entityLabel: `source term on node "${plan.node.name}"`, entity: messagePart('codeExport.entity.sourceTerm', { node: plan.node.name }), ownerPlan: plan, alwaysLocal: true, // i18n-ignore: entityLabel names the part in the exported code's comments and in bug errors
                algebraic: term.setsValue === true,
                bindings: programmable ? term.implementation.bindings : term.expressionModel.bindings,
                outputStateId: programmable ? term.implementation.output.stateId : term.expressionModel.output.stateId,
                mathJson: programmable ? null : term.expressionModel.mathJson,
                implementation: term.implementation ?? null,
                negate: false,
                parameters: term.parameters ?? [],
                identifierField: programmable ? 'key' : 'symbol',
                owner: { id: term.id, text: `node ${plan.node.name}'s own part`, seed: term.implementation?.seed ?? 0 },
                editorTarget: { targetType: 'sourceTerm', nodeId: plan.node.id, termId: term.id }
            }, stateRecord, schedules)));
        }
        plan.algebraic = orderAlgebraicTasks(plan);
        if (plan.node.implementation) plan.nodeProvider = buildNodeProvider(plan, stateRecord, schedules, updateStateIds);
        // The node's resets (docs/proposals/resetAtEvent.md): each condition and new value with the symbols they read, the node's own states,
        // the reset's parameters and the time, all at the reset's instant.
        plan.resets = (plan.node.resets ?? []).map((reset) => {
            const stateId = reset.stateId ?? plan.node.states.find((state) => state.symbol === reset.state)?.id;
            // An algebraic or found state is found at every instant: a reset cannot set it (the engine's resetOnAlgebraicState).
            if (instantIds.has(Number(stateId))) throw new LocalizedError('engine.issue.resetOnAlgebraicState', { state: instantStateLabel(plan.node, stateId) });
            const built = buildContribution({
                entityLabel: `reset on node "${plan.node.name}"`, entity: messagePart('codeExport.entity.sourceTerm', { node: plan.node.name }), ownerPlan: plan, alwaysLocal: true, // i18n-ignore: entityLabel names the part in the exported code's comments and in bug errors
                time: 'reset', bindings: reset.bindings ?? [], outputStateId: stateId, mathJson: ['List', reset.when?.mathJson, reset.value?.mathJson], implementation: null,
                negate: false, parameters: reset.parameters ?? [], identifierField: 'symbol', owner: { id: reset.id, text: `node ${plan.node.name}'s reset`, seed: 0 }
            }, stateRecord, schedules);
            // A kick (docs/proposals/resetAtEvent.md, Additive kicks): its value is the state plus Δ, written as Δ and added with the others.
            const kick = resetKickTerm(reset.value.mathJson, (reset.bindings ?? []).find((binding) => binding.kind === 'state' && binding.stateId === stateId)?.symbol);
            // A crossing (docs/proposals/resetAtEvent.md, Addendum: crossing operators): its condition read as its guard, the crossing beside it.
            const { crossing, guard } = splitResetCrossing(reset.when.mathJson);
            return {
                id: reset.id, stateLocalIndex: built.outputLocalIndex, crosses: reset.fires === 'crosses', condition: guard, crossing, value: kick ?? reset.value.mathJson,
                adds: kick !== null, symbols: built.symbols, nodeName: plan.node.name, stateName: plan.node.states.find((state) => state.id === stateId)?.name ?? ''
            };
        });
    }

    for (const node of enabledNodes) {
        // A node program whose values settle within the step (docs/proposals/updateTiming.md, change 1) is not written yet, by code
        // export or FMU export (which builds the same model): refused by name, saying how to proceed and what that changes. One that
        // gives only rates settles nothing, and is written as any other.
        if (programSettlesUpdates(node, updateStateIds)) {
            throw new LocalizedError('codeExport.programSettles', { node: node.name });
        }
        if (!options.wholeModel && node.numerics?.integration === 'semiImplicit') {
            throw new LocalizedError('codeExport.semiImplicit', { node: node.name });
        }
        // Resets at events (docs/proposals/resetAtEvent.md): a Co-Simulation FMU writes them under Euler, node by node, only; under a
        // whole-model method it refuses them by name rather than leave them out, which would run the model without them. A Model Exchange FMU
        // carries them as event updates (docs/proposals/modelExchange.md, Export), its host seeing the instants.
        if (node.resets?.length && options.wholeModel && options.fmu && !options.modelExchange) throw new LocalizedError('codeExport.resets', { node: node.name });
    }
    const unpackedByArrayId = new Map();
    for (const edge of document.edges ?? []) {
        if (edge.arrayId == null) continue;
        if (!unpackedByArrayId.has(edge.arrayId)) unpackedByArrayId.set(edge.arrayId, []);
        unpackedByArrayId.get(edge.arrayId).push(edge);
    }
    const rawArraysById = new Map((sourceDocument.relationshipArrays ?? []).map((arr) => [arr.id, arr]));
    const handledArrayIds = new Set();
    const patternArrays = [];
    const allNodesById = new Map((document.nodes ?? []).map((node) => [node.id, node]));
    const stateIdByGlobalIndex = new Map([...stateRecord.values()].map((rec) => [rec.globalIndex, rec.state.id]));
    // After the model's own relationships, each array in its turn, as the expanded model lists its members: a member written out on its own
    // as a relationship, or an array's terms (added to their nodes when the relationships reach the array, so each node adds them in the
    // expanded model's order).
    const fallbackEdges = [];
    for (const record of document.relationshipArrays ?? []) {
        const def = record.definition ?? {};
        const pattern = record.members?.pattern;
        const unpackedEdges = unpackedByArrayId.get(record.id) ?? [];
        const rawRecord = rawArraysById.get(record.id);
        // A program in the current format, with one output, is kept packed: one instance a member (programEntries); any other program, or
        // one whose nodes differ in a unit it reads or sets, is written out member by member.
        const packedProgram = def.implementation ? programSourceVersion(def.implementation.kind, def.implementation.source) === 2
            && !Array.isArray(def.implementation.outputs) && programArrayUnitsAgree(record, allNodesById) : true;
        let skipPattern = (pattern !== 'unorderedPairs' && pattern !== 'orderedPairs' && pattern !== 'pairs')
            || !packedProgram || Array.isArray(def.equationModel?.outputs)
            || (unpackedEdges.length > 0 && !unpackedMatchesRecord(record, unpackedEdges));
        // In an FMU each member's own parameter is an FMI variable of its own, as the expanded model's relationship has it: the definition's
        // own parameters are columns the FMU keeps and a host sets (buildPatternArrayPlan, fmiCodeGen.mjs), so the array stays packed. A
        // reset's own parameters are not read by the array's templates, so an array with them is still written out member by member.
        if (!skipPattern && options.fmu) {
            const resetParams = (rawRecord?.definition?.resets ?? []).flatMap((r) => r.parameters ?? []);
            if (resetParams.some((p) => typeof p.id === 'string' && p.sharedParameterId == null && p.schedule == null)) skipPattern = true;
            // A column of values that is not one of the definition's own parameters has no FMI variable to be: written out, as before.
            const ownSymbols = new Set((rawRecord?.definition?.parameters ?? []).filter((p) => typeof p.id === 'string' && p.sharedParameterId == null && p.schedule == null).map((p) => p.symbol));
            if (Object.keys(record.perMember?.parameters ?? {}).some((symbol) => !ownSymbols.has(symbol))) skipPattern = true;
        }
        // An array adding to an algebraic or found state is written out member by member: each member's term a part of the state's residual,
        // in the order the engine sums the expanded model's (docs/proposals/algebraicConstraints.md, Code export).
        if (!skipPattern && instantIds.size && arrayReachesInstant(record, def, allNodesById, instantIds)) skipPattern = true;
        const eqOnly = !relationshipResetsOnly(def);
        if (!skipPattern && eqOnly && (options.equationPatternLoop === false || saidKinds)) {
            skipPattern = true;
        }
        if (skipPattern) {
            if (!unpackedEdges.length) {
                const detached = new Set(record.detached ?? []);
                for (const member of arrayMembers(record)) {
                    if (!detached.has(member.id)) fallbackEdges.push(expandMember(record, member, allNodesById, { withArrayId: true }));
                }
            }
            continue;
        }
        handledArrayIds.add(record.id);
        if (def.enabled === false) continue;
        const arrayPlan = buildPatternArrayPlan(record, rawRecord, patternArrays.length, {
            nodeById, nodePlanById, nodePlans, stateRecord, stateOwnerNodeId, disabledNodeIds, saidKinds, updateStateIds, options, schedules
        });
        const arrayIndex = patternArrays.length;
        patternArrays.push(arrayPlan);
        const arrayTerms = { arrayTerms: [] };
        fallbackEdges.push(arrayTerms);
        if (arrayPlan.hasEquation && arrayPlan.equationTemplate) {
            const tpl = arrayPlan.equationTemplate;
            arrayPlan.nodes.forEach((nodeEntry, nodePos) => {
                if (!nodeEntry.enabled) return;
                const plan = nodeEntry.plan;
                const targetState = nodeEntry.node.states.find((s) => s.symbol === tpl.outputSymbol);
                if (!targetState) return;
                const outLocal = plan.localIndexByStateId.get(targetState.id);
                // The states the node's members bind, as the expanded export's relationships into this node bind them: each contributing
                // member's other end and the node itself (the Jacobian's pattern and the stages' reads follow them).
                const others = patternPartners(arrayPlan, nodePos, tpl);
                if (!others.length) return;
                const boundIds = [];
                for (const v of tpl.symbols.values()) {
                    if (v.kind === 'nodeState') {
                        for (const other of [nodePos, ...others]) {
                            const gid = arrayPlan.stateTables[v.tableIndex][other];
                            if (gid >= 0) {
                                const st = arrayPlan.nodes[other].node.states.find((s) => stateRecord.get(s.id)?.globalIndex === gid);
                                if (st) boundIds.push(st.id);
                            }
                        }
                    } else if (v.globalIndex !== undefined) {
                        for (const rec of stateRecord.values()) if (rec.globalIndex === v.globalIndex) boundIds.push(rec.state.id);
                    }
                }
                // A program's bindings to states, by key, over the node's members: what Stiff's Jacobian structure reads (stageReadsOf).
                const stateBindings = [];
                if (tpl.program) {
                    for (const entry of patternEntries(arrayPlan, nodePos, tpl)) {
                        const ownEnd = entry[3] ? 'target' : 'source';
                        for (const [key, v] of tpl.symbols) {
                            const gid = v.kind === 'nodeState' ? arrayPlan.stateTables[v.tableIndex][v.end === ownEnd ? nodePos : entry[0]] : v.globalIndex;
                            if (gid !== undefined && gid >= 0) stateBindings.push({ key, stateId: stateIdByGlobalIndex.get(gid) });
                        }
                    }
                }
                arrayTerms.arrayTerms.push({ plan, contribution: {
                    entityLabel: `relationship array "${arrayPlan.name}"`,
                    entity: messagePart('codeExport.entity.relationship', { name: arrayPlan.name }),
                    outputStateId: targetState.id,
                    outputLocalIndex: outLocal,
                    negate: false,
                    symbols: new Map(tpl.symbols),
                    mathJson: tpl.mathJson,
                    implementation: tpl.program ? def.implementation : null,
                    boundStateIds: [...new Set(boundIds)],
                    algebraic: false,
                    stateBindings,
                    outputUnit: targetState.unit ?? '',
                    programOwner: tpl.program ? { arrayIndex, seed: tpl.seed } : null,
                    plan,
                    editorTarget: { targetType: 'edge', arrayId: record.id },
                    arrayId: record.id,
                    patternLoop: {
                        arrayPlan, arrayIndex, nodePos, mathJson: tpl.mathJson, symbols: new Map(tpl.symbols),
                        outputLocalIndex: outLocal, outputRole: tpl.outputRole, ordered: arrayPlan.ordered, directionality: tpl.directionality,
                        program: Boolean(tpl.program)
                    }
                } });
            });
        }
    }

    const edgesToProcess = fallbackEdges.length ? [...(document.edges ?? []), ...fallbackEdges] : (document.edges ?? []);
    for (const edge of edgesToProcess) {
        if (edge.arrayTerms) {
            for (const { plan, contribution } of edge.arrayTerms) plan.contributions.push(contribution);
            continue;
        }
        if (edge.arrayId != null && handledArrayIds.has(edge.arrayId)) continue;
        if (edge.enabled === false) continue;
        // A relationship that only resets (a collision) adds no term; its resets are below. One that only holds (conditions and no equation)
        // adds none either: its conditions are found below.
        if (relationshipResetsOnly(edge) || relationshipHoldsOnly(edge)) continue;
        if (Array.isArray(edge.equationModel?.outputs)) {
            throw new LocalizedError('codeExport.setsSeveralStates', { name: edge.name });
        }
        if (disabledNodeIds.has(edge.source.nodeId) || disabledNodeIds.has(edge.target.nodeId)) continue;
        const programmable = edge.implementation != null;
        if (programmable && Array.isArray(edge.implementation.outputs)) {
            throw new LocalizedError('codeExport.relationshipSeveralOutputs', { name: edge.name });
        }
        const outputRole = programmable ? edge.implementation.output.role : edge.equationModel.output.role;
        const outputStateId = programmable ? edge.implementation.output.stateId : edge.equationModel.output.stateId;
        const outputPlan = nodePlanById.get(stateOwnerNodeId.get(outputStateId));
        const bindings = programmable ? edge.implementation.bindings : edge.equationModel.bindings;
        const mathJson = programmable ? null : edge.equationModel.mathJson;
        const identifierField = programmable ? 'key' : 'symbol';
        const owner = { id: edge.id, text: `relationship ${nodeById.get(edge.source.nodeId)?.name} → ${nodeById.get(edge.target.nodeId)?.name}`, seed: edge.implementation?.seed ?? 0 };
        // Into an Update (a file that says its kinds), the relationship's single equation sets the value: worked out once per step with the
        // node's other values (exportKinds refused it in a settling node).
        const setsValue = (stateId) => saidKinds && updateStateIds.has(Number(stateId));
        if (outputPlan) {
            (setsValue(outputStateId) ? outputPlan.oncePerStep : outputPlan.contributions).push(fittedStart(edge.fittedStart, buildContribution({
                entityLabel: `relationship "${edge.name}"`, entity: messagePart('codeExport.entity.relationship', { name: edge.name }), ownerPlan: outputPlan, alwaysLocal: false, algebraic: setsValue(outputStateId),
                bindings, outputStateId, mathJson, implementation: edge.implementation ?? null, negate: false,
                parameters: edge.parameters ?? [], identifierField, owner, editorTarget: { targetType: 'edge', edgeId: edge.id, ...(edge.arrayId != null ? { arrayId: edge.arrayId } : {}) }, arrayId: edge.arrayId ?? null
            }, stateRecord, schedules)));
        }
        if (edge.directionality === 'bidirectional') {
            const otherNodeId = outputRole === 'target' ? edge.source.nodeId : edge.target.nodeId;
            const otherNode = nodeById.get(otherNodeId);
            const otherPlan = nodePlanById.get(otherNodeId);
            if (otherNode && otherPlan) {
                const otherEndpoint = outputRole === 'target' ? edge.source : edge.target;
                let otherStateId = otherEndpoint?.stateId;
                if (otherStateId == null || !otherNode.states.some((state) => state.id === otherStateId)) {
                    otherStateId = otherNode.states[0]?.id;
                }
                if (otherStateId == null) throw new Error(`Bidirectional relationship "${edge.name}" has an endpoint with no states.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
                if (setsValue(otherStateId) && !otherPlan.updatesOncePerStep) {
                    throw new LocalizedError('codeExport.farEndUpdate', { name: edge.name, node: otherNode.name, then: toOncePerStep(otherNode.name) });
                }
                (setsValue(otherStateId) ? otherPlan.oncePerStep : otherPlan.contributions).push(buildContribution({
                    entityLabel: `relationship "${edge.name}"`, entity: messagePart('codeExport.entity.relationship', { name: edge.name }), ownerPlan: otherPlan, alwaysLocal: false, algebraic: setsValue(otherStateId),
                    bindings, outputStateId: otherStateId, mathJson, implementation: edge.implementation ?? null, negate: true,
                    parameters: edge.parameters ?? [], identifierField, owner, editorTarget: { targetType: 'edge', edgeId: edge.id, ...(edge.arrayId != null ? { arrayId: edge.arrayId } : {}) }, arrayId: edge.arrayId ?? null
                }, stateRecord, schedules));
            }
        }
    }

    // The instant system (src/constraintExport.mjs): the parts reaching algebraic states taken out of the nodes' rates (each node's own, then
    // the relationships', as the engine's residual tasks are), the conditions found on found states, the Newton blocks worked out.
    let instant = null;
    const conditionEntries = [];
    for (const node of enabledNodes) for (const condition of conditionsOf(node)) conditionEntries.push({ condition, owner: node, relationship: false });
    for (const edge of document.edges ?? []) {
        if (edge.enabled === false || disabledNodeIds.has(edge.source?.nodeId) || disabledNodeIds.has(edge.target?.nodeId)) continue;
        for (const condition of conditionsOf(edge)) conditionEntries.push({ condition, owner: edge, relationship: true });
    }
    if (instantIds.size || conditionEntries.length) {
        for (const plan of nodePlans) {
            plan.residualParts = plan.contributions.filter((contribution) => instantIds.has(Number(contribution.outputStateId)));
            plan.contributions = plan.contributions.filter((contribution) => !instantIds.has(Number(contribution.outputStateId)));
            plan.residualParts.push(...nodeProgramResidualParts(plan, instantIds, stateRecord));
            // A found state is found by conditions: no part may add to it (the engine's foundStateHasParts).
            const ontoFound = plan.residualParts.find((part) => foundIds.has(Number(part.outputStateId)));
            if (ontoFound) {
                const record = stateRecord.get(Number(ontoFound.outputStateId)) ?? stateRecord.get(ontoFound.outputStateId);
                throw new LocalizedError('engine.issue.foundStateHasParts', { state: instantStateLabel(record.node, record.state.id) });
            }
        }
        instant = compileInstantSystem({
            nodePlans, stateRecord, globalStateCount: globalIndex, unknownIds: instantIds, foundIds, conditions: conditionEntries, compileExpression: compileExpressionNode,
            // The Update states (an Update holds through the step: index reduction takes its rate as zero).
            updateIndexes: nodePlans.flatMap((plan) => [...plan.algebraic, ...(plan.oncePerStep ?? [])].map((task) => stateRecord.get(task.outputStateId)?.globalIndex)
                .concat((plan.nodeProvider?.outputs ?? []).filter((output) => output.setsValue).map((output) => stateRecord.get(plan.node.states[output.localIndex].id).globalIndex)))
                .filter((index) => index !== undefined),
            // A condition's part: left - right, reading the states its bindings name (a node's condition may leave its own node unsaid), the
            // relationship's parameters and then its own, at the instant it is found.
            buildCondition: ({ condition, owner, relationship }, homePlan, homeStateId) => buildContribution({
                entityLabel: `condition "${condition.name ?? ''}" of ${relationship ? 'relationship' : 'node'} "${owner.name}"`, // i18n-ignore: names the part in the exported code's comments
                entity: messagePart(relationship ? 'codeExport.entity.relationship' : 'codeExport.entity.sourceTerm', relationship ? { name: owner.name } : { node: owner.name }),
                ownerPlan: homePlan, alwaysLocal: false, algebraic: false,
                bindings: (condition.bindings ?? []).map((binding) => (binding.kind !== 'parameter' && binding.kind !== 'time' && binding.nodeId == null ? { ...binding, nodeId: owner.id } : binding)),
                outputStateId: homeStateId, mathJson: ['Add', condition.left.mathJson, ['Negate', condition.right.mathJson]], implementation: null, negate: false,
                parameters: [...(relationship ? owner.parameters ?? [] : []), ...(condition.parameters ?? [])], identifierField: 'symbol',
                owner: { id: condition.id, text: `${owner.name}'s condition`, seed: 0 }
            }, stateRecord, schedules)
        });
    }
    // Verlet's two parts, once every relationship's contribution is in (under a whole-model method a node's integration does not apply).
    if (!options.wholeModel) {
        for (const plan of nodePlans) if (plan.node.numerics?.integration === 'verlet') plan.verletKicked = verletParts(plan);
    }
    // The relationships' resets (docs/proposals/resetAtEvent.md, stage 3), in the order of the relationships, as the engine's: each reading
    // both ends' states from the whole vector (`snapshot`), the relationship's parameters and the time, all at its instant.
    const relationshipResets = [];
    for (const edge of edgesToProcess) {
        if (edge.arrayTerms || edge.enabled === false || !edge.resets?.length) continue;
        if (edge.arrayId != null && handledArrayIds.has(edge.arrayId)) continue;
        if (disabledNodeIds.has(edge.source.nodeId) || disabledNodeIds.has(edge.target.nodeId)) continue;
        // A Co-Simulation FMU writes resets under Euler, node by node, only: under a whole-model method it refuses them by name. A Model
        // Exchange FMU carries them as event updates.
        if (options.wholeModel && options.fmu && !options.modelExchange) throw new LocalizedError('codeExport.relationshipResets', { name: edge.name });
        for (const reset of edge.resets) {
            const endId = reset.role === 'source' ? edge.source.nodeId : edge.target.nodeId;
            const stateId = reset.stateId ?? nodeById.get(endId)?.states.find((state) => state.symbol === reset.state)?.id;
            if (instantIds.has(Number(stateId))) throw new LocalizedError('engine.issue.resetOnAlgebraicState', { state: instantStateLabel(nodeById.get(endId), stateId) });
            const record = stateRecord.get(stateId);
            if (!record) throw new Error(`A reset of relationship "${edge.name}" sets a state that is not in the model.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            const symbols = new Map();
            for (const binding of reset.bindings ?? []) {
                if (binding.kind === 'time') {
                    symbols.set(binding.symbol, { time: 'reset', comment: 'simulation time', unit: 's' });
                } else if (binding.kind === 'parameter') {
                    const parameter = (edge.parameters ?? []).find((item) => item.id === binding.parameterId);
                    if (!parameter) throw new Error(`A reset of relationship "${edge.name}" has an unresolved parameter binding.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
                    symbols.set(binding.symbol, { ...parameterSymbol(parameter, 'reset', schedules), unit: parameter.unit ?? '' });
                } else {
                    const read = stateRecord.get(binding.stateId);
                    if (!read) throw new Error(`A reset of relationship "${edge.name}" reads a disabled or missing state.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
                    symbols.set(binding.symbol, { text: `snapshot[${read.globalIndex}]`, comment: `${read.node.name}.${read.state.name}`, unit: read.state.unit ?? '', globalIndex: read.globalIndex });
                }
            }
            const kick = resetKickTerm(reset.value.mathJson, (reset.bindings ?? []).find((binding) => binding.kind === 'state' && binding.stateId === stateId)?.symbol);
            const { crossing, guard } = splitResetCrossing(reset.when.mathJson);
            relationshipResets.push({
                id: reset.id, globalIndex: record.globalIndex, nodeIndex: nodePlans.indexOf(nodePlanById.get(endId)), crosses: reset.fires === 'crosses',
                condition: guard, crossing, value: kick ?? reset.value.mathJson, adds: kick !== null, symbols, nodeName: edge.name, stateName: record.state.name, relationship: true,
                // A relationship array's member (src/arrayLoops.mjs): its array's id, so its lines can be written as one loop with its fellow members'.
                arrayId: edge.arrayId ?? null
            });
        }
    }
    const oncePerStep = oncePerStepPlan(nodePlans, stateRecord, settleUpdateIds, options);
    return { nodePlans, globalStateCount: globalIndex, stateRecord, stateOwnerNodeIndex, schedules: schedules.list, updateStateIds, oncePerStep, relationshipResets, patternArrays, instant,
        fittedStarts: fittedStarts.sort((left, right) => left.order - right.order).map(({ task }) => task) };
}

// A fitted node program's values set into its Update states at a fresh run's start, after the Updates are settled, each from the states
// as the ones before it left them, as the engine's applyFittedStartValues sets them. Each task reads the names its own place in the step
// gives it (`state`, `snapshot`, `read` and its time), all the states at the start here. `state` names the program's state vector.
export function cppFittedStartLines(model, { state = 'globalState', indent = '    ', time = '0.0' } = {}) {
    if (!model.fittedStarts?.length) return '';
    const inner = `${indent}    `;
    return [
        `${indent}// Fitted node programs' values into their Update states at the start, as the live programs set theirs.`,
        ...model.fittedStarts.map((task) => [
            `${indent}{`,
            `${inner}[[maybe_unused]] const std::vector<double> read = ${state};`,
            `${inner}[[maybe_unused]] const std::vector<double>& snapshot = read;`,
            `${inner}[[maybe_unused]] double state[${task.plan.node.states.length}] = { ${task.plan.node.states.map((entry) => `read[${model.stateRecord.get(entry.id).globalIndex}]`).join(', ')} };`,
            `${inner}[[maybe_unused]] const double stepTime = ${time};`,
            `${inner}[[maybe_unused]] const double algebraicTime = ${time};`,
            ...commentLines(task.symbols, inner, '//'),
            `${inner}const double startValue = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'cpp'), cppOperators)};`,
            `${inner}if (!std::isfinite(startValue)) throw std::runtime_error("A fitted part's start value is not a finite number.");`,
            `${inner}${state}[${task.outputGlobalIndex ?? model.stateRecord.get(task.outputStateId).globalIndex}] = startValue;`,
            `${indent}}`
        ].join('\n'))
    ].join('\n');
}

function pythonFittedStartLines(model) {
    if (!model.fittedStarts?.length) return '';
    const indent = '    ';
    return [
        `${indent}# Fitted node programs' values into their Update states at the start, as the live programs set theirs.`,
        ...model.fittedStarts.map((task) => [
            `${indent}read = list(global_state)`,
            `${indent}snapshot = read`,
            `${indent}state = [${task.plan.node.states.map((entry) => `read[${model.stateRecord.get(entry.id).globalIndex}]`).join(', ')}]`,
            `${indent}step_time = 0.0`,
            `${indent}algebraic_time = 0.0`,
            ...commentLines(task.symbols, indent, '#'),
            `${indent}start_value = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'python'), pythonOperators)}`,
            `${indent}if not math.isfinite(start_value): raise RuntimeError("A fitted part's start value is not a finite number.")`,
            `${indent}global_state[${task.outputGlobalIndex ?? model.stateRecord.get(task.outputStateId).globalIndex}] = start_value`
        ].join('\n'))
    ].join('\n');
}

// The Updates worked out once per step, in the engine's order (each node in turn, its own terms then the relationships setting its
// values, edge by edge), every state each reads taken from `read`: the states as the step left them, but a settling node's Updates as
// they were at the step's start, since the engine works those out after these. Null when there are none. What code export does not
// write yet beside them is refused, saying how to proceed: a whole-model method, a program setting such a value, a program in the
// current format anywhere in the model (whose values the engine puts in place in a different order).
function oncePerStepPlan(nodePlans, stateRecord, settleUpdateIds, options) {
    const tasks = nodePlans.flatMap((plan) => plan.oncePerStep);
    if (!tasks.length) return null;
    const first = tasks[0].plan.node.name;
    if (options.wholeModel) {
        throw new LocalizedError('codeExport.oncePerStepOnlyEuler', { node: first });
    }
    const program = tasks.find((task) => task.implementation);
    if (program) throw new LocalizedError('codeExport.programSetsOncePerStep', { entity: program.entity, then: toSettle(program.plan.node.name) });
    const version2 = nodePlans.find((plan) => [...plan.contributions, ...plan.algebraic, ...(plan.nodeProvider ? [plan.nodeProvider] : [])]
        .some((task) => task.implementation?.providerApiVersion === 2));
    if (version2) throw new LocalizedError('codeExport.oncePerStepBesideProgram', { node: first, programNode: version2.node.name, then: toSettle(first) });
    for (const task of tasks) {
        task.symbols = new Map([...task.symbols].map(([key, value]) => [key, value.globalIndex !== undefined ? { ...value, text: `read[${value.globalIndex}]` } : value]));
        task.outputGlobalIndex = stateRecord.get(task.outputStateId).globalIndex;
    }
    const writes = [...new Set(tasks.map((task) => task.outputGlobalIndex))];
    const settled = [...settleUpdateIds].filter((stateId) => stateRecord.has(stateId)).map((stateId) => stateRecord.get(stateId).globalIndex);
    return { tasks, writes, settled };
}

// A Verlet node's two parts, as engine/src/executionPlan.cpp's assignVerletParts finds them: the states before the first one whose
// rate reads a state listed before it, and the rest, counting only states with a rate and only what equations read (a program term
// is held through the substep). Per state, true for the first part. A rate reading its own part is refused in the engine's words.
function verletParts(plan) {
    if (plan.nodeProvider) throw new Error('A node with a computational-node provider is integrated explicitly.'); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    const states = plan.node.states;
    const count = states.length;
    const hasRate = new Array(count).fill(false);
    for (const contribution of plan.contributions) hasRate[contribution.outputLocalIndex] = true;
    const reads = Array.from({ length: count }, () => new Set());
    for (const contribution of plan.contributions) {
        if (contribution.implementation) continue;
        for (const symbol of mathJsonSymbols(contribution.mathJson)) {
            const local = /^state\[(\d+)\]$/.exec(contribution.symbols.get(symbol)?.text ?? '');
            if (local && hasRate[Number(local[1])]) reads[contribution.outputLocalIndex].add(Number(local[1]));
        }
    }
    const sorted = reads.map((set) => [...set].sort((left, right) => left - right));
    let split = sorted.findIndex((list, index) => list.length && list[0] < index);
    if (split < 0) split = count;
    const kicked = states.map((state, index) => index < split && hasRate[index]);
    const name = (entity) => entity.name || String(entity.id);
    sorted.forEach((list, index) => {
        for (const read of list) {
            if (read !== index && kicked[read] !== kicked[index]) continue;
            const splitText = split === count ? messagePart('codeExport.verlet.onePart') : messagePart('codeExport.verlet.secondPart', { state: name(states[split]) });
            const problem = read === index ? messagePart('codeExport.verlet.readsItself', { state: name(states[index]) })
                : messagePart('codeExport.verlet.readsSamePart', { state: name(states[index]), other: name(states[read]) });
            throw new LocalizedError('codeExport.verlet', { node: name(plan.node), problem, split: splitText });
        }
    });
    return kicked;
}

// The indexes of a Verlet node's states with a rate, in its first part (kicked) or its second (drifted), and its contributions split
// as the engine splits them: program terms held, equations into the first part, equations into the second.
function verletGroups(plan) {
    const indexes = { kicked: [], drifted: [] };
    const groups = { held: [], kick: [], drift: [] };
    for (const contribution of plan.contributions) {
        const first = plan.verletKicked[contribution.outputLocalIndex];
        const list = indexes[first ? 'kicked' : 'drifted'];
        if (!list.includes(contribution.outputLocalIndex)) list.push(contribution.outputLocalIndex);
        groups[contribution.implementation ? 'held' : first ? 'kick' : 'drift'].push(contribution);
    }
    return { ...indexes, ...groups };
}

// A node's substeps in C++, from `const double nodeTimeStep` on, with its states in `state` (shared with fmiCodeGen.mjs). Euler: every
// contribution at the substep's start, then every state moves. Verlet (engine/src/executionPlan.cpp, integrateVerletNode): program
// terms held from the substep's start; the first part half a step with its rates at the start, the second a whole step with its rates
// at the middle, the first the other half with its rates at the end, which are the next substep's at its start. Each block sets its
// own stepTime, the instant a time binding or a schedule reads.

// ---- Resets (docs/proposals/resetAtEvent.md), under Euler, node by node, as the engine applies them (applyNodeResets in
// engine/src/executionPlan.cpp): at the end of each of a node's substeps, every condition read again and the resets that became true
// applied together, each reading the node's states just before the instant, in rounds; and at a global step's instant, before the nodes
// step, those an Update or a schedule made true since the last step's end. The rounds are engine/include/konjugate/integrators/resets.hpp,
// pasted in. ----

export const hasResets = (model) => model.nodePlans.some((plan) => plan.resets?.length) || hasRelationshipResets(model);
// A relationship's resets (stage 3): under Euler they are applied to the whole vector at each global step's instant and end, together with the
// nodes' (applyGlobalResets), as the engine's applyEulerGlobalResets.
export const hasRelationshipResets = (model) => (model.relationshipResets?.length ?? 0) > 0 || (model.patternArrays ?? []).some((array) => array.resets.length > 0);

// The words a run stopped with, as the engine says them.
const resetMessages = (reset) => ({
    endless: (time, language) => (language === 'cpp'
        ? `"Resets set each other without end at " + std::to_string(${time}) + " s: ${cppStringText(`${reset.nodeName}'s reset of ${reset.stateName}`)} fired 100 times without time passing. A reset's new value must not make its own condition become true again."`
        : `f"Resets set each other without end at {${time}} s: ${pythonStringText(`${reset.nodeName}'s reset of ${reset.stateName}`)} fired 100 times without time passing. A reset's new value must not make its own condition become true again."`), // i18n-ignore: the exported program's own message, the engine's words
    notFinite: (time, language) => (language === 'cpp'
        ? `"${cppStringText(`${reset.nodeName}'s reset of ${reset.stateName}`)} gave a value that is not a finite number at " + std::to_string(${time}) + " s, so the run stopped there."`
        : `f"${pythonStringText(`${reset.nodeName}'s reset of ${reset.stateName}`)} gave a value that is not a finite number at {${time}} s, so the run stopped there."`) // i18n-ignore: the exported program's own message, the engine's words
});
const cppStringText = (text) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
const pythonStringText = (text) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\{/g, '{{').replace(/\}/g, '}}');

// KONJUGATE_AS_INTERPRETED(expression): the expression's value, each operation rounded on its own, by a lambda whose body contracts no
// multiply-add (clang's pragma, for macOS's -ffp-contract=on and Zig's clang; GCC and MSVC build Konjugate's code with no contraction already).
const cppAsInterpretedDefinition = [
    '#ifndef KONJUGATE_AS_INTERPRETED',
    '#if defined(__clang__)',
    '#define KONJUGATE_AS_INTERPRETED(...) ([&]() { _Pragma("clang fp contract(off)") return (__VA_ARGS__); }())',
    '#else',
    '#define KONJUGATE_AS_INTERPRETED(...) (__VA_ARGS__)',
    '#endif',
    '#endif'
].join('\n');

// For tests only, never an export setting: the same macro rounding each expression's multiply-adds once (clang's pragma, with the
// instruction allowed on x86-64, whose baseline has none), as a compiler contracting them would, while the code around it keeps the
// build's own rounding. A test builds it to check that it differs from the engine (so the engine's rounding is what the build keeps) and
// to name the multiply-add when an export does not match. A compiler that cannot be told to (GCC, MSVC) stops at the #error. On x86-64 the
// lambda asks for FMA itself, so it is not inlined into callers built without it: for correctness tests only, never for timing.
export const fusedRoundingUnavailable = 'KONJUGATE_FUSED_ROUNDING_NEEDS_CLANG';
const cppFusedDefinition = [
    '#ifndef KONJUGATE_AS_INTERPRETED',
    '#if defined(__clang__) && defined(__x86_64__)',
    '#define KONJUGATE_AS_INTERPRETED(...) ([&]() __attribute__((target("fma"))) { _Pragma("clang fp contract(on)") return (__VA_ARGS__); }())',
    '#elif defined(__clang__)',
    '#define KONJUGATE_AS_INTERPRETED(...) ([&]() { _Pragma("clang fp contract(on)") return (__VA_ARGS__); }())',
    '#else',
    `#error ${fusedRoundingUnavailable}`,
    '#endif',
    '#endif'
].join('\n');

// C++ `source` with KONJUGATE_AS_INTERPRETED defined after its `includes` when an expression in it uses it, as the Python program
// defines _divide only when it divides. `rounding` is 'engine' (each operation on its own, what every export writes) or, for tests only,
// 'fused' (cppFusedDefinition).
export function withAsInterpretedDefinition(source, includes, rounding = 'engine') {
    if (rounding !== 'engine' && rounding !== 'fused') throw new Error(`Unknown rounding: ${rounding}.`); // i18n-ignore: a test's own option
    const definition = rounding === 'fused' ? cppFusedDefinition : cppAsInterpretedDefinition;
    if (!source.includes('KONJUGATE_AS_INTERPRETED(')) return source;
    // The includes are the place: a source without them would use the macro undefined, which no compiler should be left to find.
    if (!includes || !source.includes(includes)) throw new Error('KONJUGATE_AS_INTERPRETED is used but the source has no includes block to define it after.'); // i18n-ignore: a bug in code generation if a person ever meets it
    return source.replace(includes, () => `${includes}\n${definition}`);
}

// Each node's reset functions are kept out of line: inlined, a thousand nodes' made one function the compiler took over ten minutes
// to optimise (its time grows faster than the function), and apart they compile in about two. Nothing a value is changes: contraction
// stays within a statement. A compiler without GCC's attribute (MSVC) inlines as it likes, and one's own definition is kept.
export const cppNoinlineDefinition = [
    '#ifndef KONJUGATE_NOINLINE',
    '#if defined(__GNUC__) || defined(__clang__)',
    '#define KONJUGATE_NOINLINE __attribute__((noinline))',
    '#else',
    '#define KONJUGATE_NOINLINE',
    '#endif',
    '#endif'
].join('\n');

// At main's scope, for each node with resets: its conditions and its new values, read from the node's states (`state`, its own order), and
// applyResets<n>(time, state, held), which applies them at `time` to the node's states in place, whether any changed; and the conditions
// as they held at the last global step's end (resetHeld<n>).
export function cppResetDeclarations(model, { held = (nodeIndex) => `resetHeld${nodeIndex}`, members = false, relationshipHeld = 'relationshipResetHeld',
    established = 'resetsEstablished', beforeState = 'resetBeforeState', relationshipSides = 'relationshipResetSides' } = {}) {
    const lines = (model.patternArrays ?? []).length ? patternArraySetupLines(model, null, 'cpp', '    ', {
        needsPairsFn: (arr) => arr.resets.length > 0, doubleLiteral, pythonStringContents
    }) : [];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        const count = plan.resets.length;
        const stateCount = plan.node.states.length;
        const crossing = planHasCrossings(plan);
        lines.push(
            `    // Node ${plan.node.name}'s resets: each condition (1 while it holds) and new value, from the node's states just before the instant.`,
            `    const auto resetConditions${nodeIndex} = [&](double resetTime, const std::vector<double>& values, std::vector<unsigned char>& held) KONJUGATE_NOINLINE {`,
            '        [[maybe_unused]] const double* state = values.data();',
            '        static_cast<void>(resetTime);',
            `        held.resize(${count});`,
            ...plan.resets.map((reset, index) => `        held[${index}] = ${emitExpression(compileExpressionNode(reset.condition), symbolTexts(reset.symbols, 'cpp'), cppOperators)} ? 1 : 0;`),
            '    };',
            `    const auto resetValues${nodeIndex} = [&](double resetTime, const std::vector<double>& values, const std::vector<unsigned char>& firing, std::vector<double>& next) KONJUGATE_NOINLINE {`,
            '        [[maybe_unused]] const double* state = values.data();',
            '        static_cast<void>(resetTime);',
            `        next.resize(${count});`,
            ...plan.resets.map((reset, index) => `        if (firing[${index}]) next[${index}] = ${emitExpression(compileExpressionNode(reset.value), symbolTexts(reset.symbols, 'cpp'), cppOperators)};`),
            '    };',
            // Each crossing's side of zero (docs/proposals/resetAtEvent.md, Addendum: crossing operators), from the node's states.
            ...(crossing ? [
                `    const auto resetSides${nodeIndex} = [&](double resetTime, const std::vector<double>& values, std::vector<unsigned char>& sides) KONJUGATE_NOINLINE {`,
                '        [[maybe_unused]] const double* state = values.data();',
                '        static_cast<void>(resetTime);',
                `        sides.assign(${count}, 0);`,
                ...plan.resets.flatMap((reset, index) => (reset.crossing ? [`        sides[${index}] = konjugate::integrators::crossingSide(${emitExpression(compileExpressionNode(reset.crossing.left), symbolTexts(reset.symbols, 'cpp'), cppOperators)} - ${emitExpression(compileExpressionNode(reset.crossing.right), symbolTexts(reset.symbols, 'cpp'), cppOperators)});`] : [])),
                '    };'
            ] : []),
            // With `sides` (a substep's end, along the flow), each crossing whose side changed since the last substep's end in its direction fires.
            `    const auto applyResets${nodeIndex} = [&](double resetTime, double* state, std::vector<unsigned char>& held${crossing ? ', std::vector<unsigned char>* sides = nullptr' : ''}) KONJUGATE_NOINLINE {`,
            `        std::vector<double> values(state, state + ${stateCount});`,
            `        konjugate::integrators::Resets resets(resetConditions${nodeIndex}, resetValues${nodeIndex}, std::vector<std::size_t>{ ${plan.resets.map((reset) => reset.stateLocalIndex).join(', ')} },`,
            `            std::vector<unsigned char>{ ${plan.resets.map((reset) => (reset.crosses ? 1 : 0)).join(', ')} }, std::vector<unsigned char>{ ${plan.resets.map((reset) => (reset.adds ? 1 : 0)).join(', ')} }${cppCrossingArgument(plan.resets)});`,
            '        resets.held = held;',
            ...(crossing ? [
                '        std::vector<unsigned char> sidesNow;',
                '        if (sides) {',
                `            resetSides${nodeIndex}(resetTime, values, sidesNow);`,
                ...plan.resets.flatMap((reset, index) => (reset.crossing ? [`            resets.crossed[${index}] = konjugate::integrators::crossingFires(${reset.crossing.direction}, (*sides)[${index}], sidesNow[${index}]) ? 1 : 0;`] : [])),
                '        }'
            ] : []),
            '        const bool changed = resets.apply(resetTime, values, [](double, std::vector<double>&) {});',
            '        held = resets.held;',
            ...(crossing ? [
                '        if (sides) {',
                `            if (changed) resetSides${nodeIndex}(resetTime, values, *sides);`,
                '            else *sides = sidesNow;',
                '        }'
            ] : []),
            ...plan.resets.flatMap((reset, index) => [
                `        if (resets.endless && resets.culprit == ${index}) throw std::runtime_error(${resetMessages(reset).endless('resetTime', 'cpp')});`,
                `        if (resets.notFinite && resets.culprit == ${index}) throw std::runtime_error(${resetMessages(reset).notFinite('resetTime', 'cpp')});`
            ]),
            `        for (int index = 0; index < ${stateCount}; ++index) state[index] = values[static_cast<std::size_t>(index)];`,
            '        return changed;',
            '    };',
            ...(members ? [] : [`    std::vector<unsigned char> ${held(nodeIndex)};`])
        );
    });
    if (hasResets(model) && !members) {
        if (hasRelationshipResets(model)) lines.push(`    std::vector<unsigned char> ${relationshipHeld};`);
        lines.push(`    bool ${established} = false;`);
    }
    // A relationship's crossings: each one's side at the last global step's instant, after its resets (read again there, so an FMU keeps it
    // within a step), and every state as the step left it before its resets, each node's before its last substep's.
    if (hasRelationshipCrossings(model)) lines.push(`    std::vector<unsigned char> ${relationshipSides};`, `    std::vector<double> ${beforeState}(${model.globalStateCount}, 0.0);`);
    lines.push(...cppGlobalResetLines(model, { held, relationshipHeld, established, relationshipSides }));
    return lines;
}

// A node's resets at its substeps' ends under Euler (docs/proposals/resetAtEvent.md): what its integrate lambda reads at the step's start
// (whether each condition held, and each crossing's side) and the call at a substep's end, which keeps the node's states before its resets
// when a relationship's crossing reads them. { startLines, call(time, then) }: `then`, when given, runs after resets that fired.
export function cppNodeResetPieces(model, plan, nodeIndex) {
    if (!plan.resets?.length) return null;
    const stateCount = plan.node.states.length;
    const crossing = planHasCrossings(plan);
    const capture = hasRelationshipCrossings(model);
    const startLines = [
        '        std::vector<unsigned char> resetHeldNow;',
        `        resetConditions${nodeIndex}(currentTime, std::vector<double>(state, state + ${stateCount}), resetHeldNow);`,
        ...(crossing ? ['        std::vector<unsigned char> resetSidesNow;', `        resetSides${nodeIndex}(currentTime, std::vector<double>(state, state + ${stateCount}), resetSidesNow);`] : []),
        ...(capture ? ['        std::vector<double> resetBefore;'] : [])
    ];
    const call = (time, then = null) => {
        const apply = `applyResets${nodeIndex}(${time}, state, resetHeldNow${crossing ? ', &resetSidesNow' : ''})`;
        if (!capture) return then ? `            if (${apply}) ${then}` : `            ${apply};`;
        return [
            `            resetBefore.assign(state, state + ${stateCount});`,
            then ? `            if (${apply}) ${then} else resetBefore.clear();` : `            if (!${apply}) resetBefore.clear();`
        ].join('\n');
    };
    return { startLines, call };
}

// With a relationship's crossing: what a node writes beside its states as it commits them, its states before its last substep's resets
// (when they fired there; its states as they are otherwise), into `beforeState`, every node's, so a rank's share is gathered with its states.
export function cppResetBeforeCommitLines(model, plan, { beforeState = 'resetBeforeState' } = {}) {
    if (!hasRelationshipCrossings(model)) return [];
    return plan.node.states.map((state, index) => {
        const target = `${beforeState}[${model.stateRecord.get(state.id).globalIndex}]`;
        return plan.resets?.length ? `        ${target} = resetBefore.empty() ? state[${index}] : resetBefore[${index}];` : `        ${target} = state[${index}];`;
    });
}

// With relationships' resets (stage 3): applyGlobalResets(time, values), every reset, the nodes' in plan order and then the relationships',
// applied together to the whole vector, as the engine's applyEulerGlobalResets: at a global step's instant (what an Update or a schedule made
// true) and at its end, before its Updates. The first reading only reads.
function cppGlobalResetLines(model, { held, relationshipHeld, established, relationshipSides }) {
    if (!hasRelationshipResets(model)) return [];
    const crossings = hasRelationshipCrossings(model);
    const places = [];
    model.nodePlans.forEach((plan, nodeIndex) => (plan.resets ?? []).forEach((reset, index) => places.push({ plan, nodeIndex, reset, index })));
    const relationshipOffset = places.length;
    model.relationshipResets.forEach((reset, index) => places.push({ reset, index, relationship: true }));
    const patArrays = (model.patternArrays ?? []).map((arr, ai) => ({ arr, ai })).filter(({ arr }) => arr.resets.length > 0);
    let patTotalResets = 0;
    let patTotalSides = model.relationshipResets.length;
    const patMeta = patArrays.map(({ arr, ai }) => {
        const resetOffset = relationshipOffset + model.relationshipResets.length + patTotalResets;
        const sideOffset = patTotalSides;
        const slotCount = arr.resets.length;
        const memberResetCount = arr.activeCount * slotCount;
        patTotalResets += memberResetCount;
        if (arr.resets.some((r) => r.crossing)) patTotalSides += memberResetCount;
        return { arr, ai, resetOffset, sideOffset, slotCount };
    });
    const count = places.length + patTotalResets;
    const nodeRanges = [];
    let offset = 0;
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        nodeRanges.push({ plan, nodeIndex, offset, count: plan.resets.length, list: nodeStateList(model, plan, 'at') });
        offset += plan.resets.length;
    });
    const relationshipTexts = (reset) => symbolTexts(reset.symbols, 'cpp');
    const globalIndex = (place) => (place.relationship ? place.reset.globalIndex : model.stateRecord.get(place.plan.node.states[place.reset.stateLocalIndex].id).globalIndex);
    const totalRelResetCount = model.relationshipResets.length + patTotalResets;
    return [
        '    // The relationships\' resets (docs/proposals/resetAtEvent.md, stage 3), applied with the nodes\' to the whole vector at each global step\'s',
        '    // instant and end: a node\'s substeps cannot set another node\'s states, so a collision is set at the end of the global step it happened in.',
        // Each relationship crossing's side of zero (docs/proposals/resetAtEvent.md, Addendum: crossing operators), from the whole vector.
        ...(crossings ? [
            '    const auto relationshipSidesOf = [&](double resetTime, const std::vector<double>& at, std::vector<unsigned char>& sides) {',
            '        [[maybe_unused]] const std::vector<double>& snapshot = at;',
            '        static_cast<void>(resetTime);',
            `        sides.assign(${patTotalSides}, 0);`,
            ...loopedLines(model.relationshipResets.flatMap((reset, index) => (reset.crossing ? [{ key: reset.arrayId, lines: [`        sides[${index}] = konjugate::integrators::crossingSide(${emitExpression(compileExpressionNode(reset.crossing.left), relationshipTexts(reset), cppOperators)} - ${emitExpression(compileExpressionNode(reset.crossing.right), relationshipTexts(reset), cppOperators)});`] }] : [])), 'cpp'),
            ...patMeta.flatMap(({ arr, ai, sideOffset, slotCount }) => (arr.resets.some((r) => r.crossing) ? [
                `        for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) {`,
                `            const auto& pair = arr${ai}_pairs[m];`,
                ...arr.resets.flatMap((r, si) => {
                    if (!r.crossing) return [];
                    const texts = patternSymbolTexts(r.symbols, 'cpp', { arrayIndex: ai, vector: 'at', time: 'reset', doubleLiteral });
                    return [`            sides[${sideOffset} + m * ${slotCount} + ${si}] = konjugate::integrators::crossingSide(${emitExpression(compileExpressionNode(r.crossing.left), texts, cppOperators)} - ${emitExpression(compileExpressionNode(r.crossing.right), texts, cppOperators)});`];
                }),
                '        }'
            ] : [])),
            '    };'
        ] : []),
        // `flow`: at a global step's end, where a relationship's crossing across the step fires, its side then read from `beforeResets` (the
        // states before the step's resets, a node's own at its last substep's among them) against its side at the step's start.
        `    const auto applyGlobalResets = [&](double globalResetTime, std::vector<double>& values${crossings ? ', bool flow = false, const std::vector<double>* beforeResets = nullptr' : ''})${model.instant ? ' -> bool' : ''} {`,
        ...(crossings ? [
            '        std::vector<unsigned char> sidesNow;',
            '        relationshipSidesOf(globalResetTime, beforeResets ? *beforeResets : values, sidesNow);'
        ] : []),
        '        const auto heldOf = [&](double resetTime, const std::vector<double>& at, std::vector<unsigned char>& out) {',
        `            out.assign(${count}, 0);`,
        '            [[maybe_unused]] const std::vector<double>& snapshot = at;',
        '            std::vector<unsigned char> part;',
        ...nodeRanges.flatMap((range) => [
            `            resetConditions${range.nodeIndex}(resetTime, std::vector<double>{ ${range.list.join(', ')} }, part);`,
            `            for (std::size_t index = 0; index < part.size(); ++index) out[${range.offset} + index] = part[index];`
        ]),
        ...loopedLines(model.relationshipResets.map((reset, index) => ({ key: reset.arrayId, lines: [`            out[${relationshipOffset + index}] = ${emitExpression(compileExpressionNode(reset.condition), relationshipTexts(reset), cppOperators)} ? 1 : 0;`] })), 'cpp'),
        ...patMeta.flatMap(({ arr, ai, resetOffset, slotCount }) => [
            `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) {`,
            `                const auto& pair = arr${ai}_pairs[m];`,
            ...arr.resets.map((r, si) => {
                const texts = patternSymbolTexts(r.symbols, 'cpp', { arrayIndex: ai, vector: 'at', time: 'reset', doubleLiteral });
                return `                out[${resetOffset} + m * ${slotCount} + ${si}] = ${emitExpression(compileExpressionNode(r.condition), texts, cppOperators)} ? 1 : 0;`;
            }),
            '            }'
        ]),
        '        };',
        '        const auto valuesOf = [&](double resetTime, const std::vector<double>& at, const std::vector<unsigned char>& firing, std::vector<double>& next) {',
        `            next.assign(${count}, 0.0);`,
        '            [[maybe_unused]] const std::vector<double>& snapshot = at;',
        ...nodeRanges.flatMap((range) => [
            '            {',
            `                const std::vector<unsigned char> only(firing.begin() + ${range.offset}, firing.begin() + ${range.offset + range.count});`,
            '                if (std::any_of(only.begin(), only.end(), [](unsigned char value) { return value != 0; })) {',
            '                    std::vector<double> part;',
            `                    resetValues${range.nodeIndex}(resetTime, std::vector<double>{ ${range.list.join(', ')} }, only, part);`,
            `                    for (std::size_t index = 0; index < ${range.count}; ++index) if (only[index]) next[${range.offset} + index] = part[index];`,
            '                }',
            '            }'
        ]),
        ...loopedLines(model.relationshipResets.map((reset, index) => ({ key: reset.arrayId, lines: [`            if (firing[${relationshipOffset + index}]) next[${relationshipOffset + index}] = ${emitExpression(compileExpressionNode(reset.value), relationshipTexts(reset), cppOperators)};`] })), 'cpp'),
        ...patMeta.flatMap(({ arr, ai, resetOffset, slotCount }) => [
            `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) {`,
            `                const auto& pair = arr${ai}_pairs[m];`,
            ...arr.resets.map((r, si) => {
                const texts = patternSymbolTexts(r.symbols, 'cpp', { arrayIndex: ai, vector: 'at', time: 'reset', doubleLiteral });
                return `                if (firing[${resetOffset} + m * ${slotCount} + ${si}]) next[${resetOffset} + m * ${slotCount} + ${si}] = ${emitExpression(compileExpressionNode(r.value), texts, cppOperators)};`;
            }),
            '            }'
        ]),
        '        };',
        ...(patMeta.length ? [
            '        static const std::vector<std::size_t> resetTargets = [&] {',
            `            std::vector<std::size_t> out = { ${places.map(globalIndex).join(', ')} };`,
            `            out.reserve(${count});`,
            ...patMeta.flatMap(({ arr, ai }) => [
                `            for (const auto& pair : arr${ai}_pairs) {`,
                ...arr.resets.map((r) => `                out.push_back(arr${ai}_s_${r.targetTableIndex}[${r.role === 'source' ? 'pair.src' : 'pair.dst'}]);`),
                '            }'
            ]),
            '            return out;',
            '        }();',
            '        static const std::vector<unsigned char> resetCrosses = [&] {',
            `            std::vector<unsigned char> out = { ${places.map((place) => (place.reset.crosses ? 1 : 0)).join(', ')} };`,
            ...patMeta.map(({ arr, ai }) => `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) out.insert(out.end(), { ${arr.resets.map((r) => (r.crosses ? 1 : 0)).join(', ')} });`),
            '            return out;',
            '        }();',
            '        static const std::vector<unsigned char> resetAdds = [&] {',
            `            std::vector<unsigned char> out = { ${places.map((place) => (place.reset.adds ? 1 : 0)).join(', ')} };`,
            ...patMeta.map(({ arr, ai }) => `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) out.insert(out.end(), { ${arr.resets.map((r) => (r.adds ? 1 : 0)).join(', ')} });`),
            '            return out;',
            '        }();',
            ...(crossings ? [
                '        static const std::vector<unsigned char> resetHasCrossing = [&] {',
                `            std::vector<unsigned char> out = { ${places.map((place) => (place.reset.crossing ? 1 : 0)).join(', ')} };`,
                ...patMeta.map(({ arr, ai }) => `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) out.insert(out.end(), { ${arr.resets.map((r) => (r.crossing ? 1 : 0)).join(', ')} });`),
                '            return out;',
                '        }();'
            ] : []),
            `        konjugate::integrators::Resets resets(heldOf, valuesOf, resetTargets, resetCrosses, resetAdds${crossings ? ', resetHasCrossing' : ''});`
        ] : [
            `        konjugate::integrators::Resets resets(heldOf, valuesOf, std::vector<std::size_t>{ ${places.map(globalIndex).join(', ')} },`,
            `            std::vector<unsigned char>{ ${places.map((place) => (place.reset.crosses ? 1 : 0)).join(', ')} }, std::vector<unsigned char>{ ${places.map((place) => (place.reset.adds ? 1 : 0)).join(', ')} }${cppCrossingArgument(places.map((place) => place.reset))});`
        ]),
        '        const auto split = [&] {',
        ...nodeRanges.map((range) => `            ${held(range.nodeIndex)}.assign(resets.held.begin() + ${range.offset}, resets.held.begin() + ${range.offset + range.count});`),
        `            ${relationshipHeld}.assign(resets.held.begin() + ${relationshipOffset}, resets.held.end());`,
        '        };',
        `        if (!${established}) {`,
        '            resets.establish(globalResetTime, values);',
        '            split();',
        `            ${established} = true;`,
        ...(crossings ? [`            relationshipSidesOf(globalResetTime, values, ${relationshipSides});`] : []),
        model.instant ? '            return false;' : '            return;',
        '        }',
        ...(crossings ? [
            `        if (${relationshipSides}.size() == sidesNow.size() && flow) {`,
            ...loopedLines(model.relationshipResets.flatMap((reset, index) => (reset.crossing ? [{ key: reset.arrayId, lines: [`            resets.crossed[${relationshipOffset + index}] = konjugate::integrators::crossingFires(${reset.crossing.direction}, ${relationshipSides}[${index}], sidesNow[${index}]) ? 1 : 0;`] }] : [])), 'cpp'),
            ...patMeta.flatMap(({ arr, ai, resetOffset, sideOffset, slotCount }) => (arr.resets.some((r) => r.crossing) ? [
                `            for (std::size_t m = 0; m < arr${ai}_pairs.size(); ++m) {`,
                ...arr.resets.flatMap((r, si) => (r.crossing ? [`                resets.crossed[${resetOffset} + m * ${slotCount} + ${si}] = konjugate::integrators::crossingFires(${r.crossing.direction}, ${relationshipSides}[${sideOffset} + m * ${slotCount} + ${si}], sidesNow[${sideOffset} + m * ${slotCount} + ${si}]) ? 1 : 0;`] : [])),
                '            }'
            ] : [])),
            '        }'
        ] : []),
        ...nodeRanges.map((range) => `        for (std::size_t index = 0; index < ${range.count}; ++index) resets.held[${range.offset} + index] = index < ${held(range.nodeIndex)}.size() ? ${held(range.nodeIndex)}[index] : 0;`),
        `        for (std::size_t index = 0; index < ${totalRelResetCount}; ++index) resets.held[${relationshipOffset} + index] = index < ${relationshipHeld}.size() ? ${relationshipHeld}[index] : 0;`,
        model.instant ? '        const bool fired = resets.apply(globalResetTime, values, [](double, std::vector<double>&) {});' : '        resets.apply(globalResetTime, values, [](double, std::vector<double>&) {});',
        '        split();',
        // Each relationship crossing's side after this instant's jumps, read from the states as they are.
        ...(crossings ? [`        relationshipSidesOf(globalResetTime, values, ${relationshipSides});`] : []),
        ...loopedLines(places.map((place, index) => ({ key: place.relationship ? place.reset.arrayId : null, lines: [
            `        if (resets.endless && resets.culprit == ${index}) { const double resetTime = globalResetTime; throw std::runtime_error(${resetMessages(place.reset).endless('resetTime', 'cpp')}); }`,
            `        if (resets.notFinite && resets.culprit == ${index}) { const double resetTime = globalResetTime; throw std::runtime_error(${resetMessages(place.reset).notFinite('resetTime', 'cpp')}); }`
        ] })), 'cpp'),
        ...patMeta.flatMap(({ arr, ai, resetOffset }) => patMeta.length ? [
            `        { const double resetTime = globalResetTime;`,
            ...emitPatternMemberCheckCpp(arr, ai, resetOffset, 'slot', 'pair.member', arr.resets.map((r) => r.stateName), '        '),
            '        }'
        ] : []),
        ...(model.instant ? ['        return fired;'] : []),
        '    };'
    ];
}

// A node's states in the whole vector, as a C++ or Python list.
const nodeStateList = (model, plan, vector) => plan.node.states.map((state) => `${vector}[${model.stateRecord.get(state.id).globalIndex}]`);

// At a global step's instant, before its snapshot: the resets whose conditions changed since the last step's end fire there, on the whole
// vector, so every node reads them; the first step reads them without firing.
export function cppResetBoundaryLines(model, { vector = 'globalState', time = 'static_cast<double>(step) * globalTimeStep', held = (nodeIndex) => `resetHeld${nodeIndex}`,
    established = 'resetsEstablished' } = {}) {
    if (!hasResets(model)) return [];
    // Beside algebraic states, a reset that fired is a jump: the states moved onto the derived conditions after a reduction, then the
    // instant system found again from them, before the nodes read it through the step (simulationRunner.cpp, integrateStep).
    const jumped = model.instant ? [
        '        if (resetsFired) {',
        ...(model.instant.reduction ? [`            instantProject(${time}, ${vector});`] : []),
        `            instantAccept(konjugate::integrators::InstantSolve::jump, ${time}, ${vector}, true);`,
        '        }'
    ] : [];
    // With relationships' resets, every reset at once on the whole vector (stage 3).
    if (hasRelationshipResets(model)) return model.instant ? [`        const bool resetsFired = applyGlobalResets(${time}, ${vector});`, ...jumped] : [`        applyGlobalResets(${time}, ${vector});`];
    const lines = [...(model.instant ? ['        bool resetsFired = false;'] : []), `        if (${established}) {`];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        const list = nodeStateList(model, plan, vector);
        const apply = `applyResets${nodeIndex}(${time}, resetState${nodeIndex}, ${held(nodeIndex)})`;
        lines.push(
            `            double resetState${nodeIndex}[${list.length}] = { ${list.join(', ')} };`,
            model.instant ? `            if (${apply}) resetsFired = true;` : `            ${apply};`,
            ...list.map((entry, index) => `            ${entry} = resetState${nodeIndex}[${index}];`)
        );
    });
    lines.push('        }', `        ${established} = true;`, ...jumped);
    return lines;
}

// At the global step's end, before its Updates: whether each condition held, for the next step's instant.
export function cppResetEndLines(model, { vector = 'globalState', time = 'static_cast<double>(step + 1) * globalTimeStep', held = (nodeIndex) => `resetHeld${nodeIndex}`,
    beforeState = 'resetBeforeState' } = {}) {
    const lines = [];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        lines.push(`        resetConditions${nodeIndex}(${time}, std::vector<double>{ ${nodeStateList(model, plan, vector).join(', ')} }, ${held(nodeIndex)});`);
    });
    // The relationships' resets at the step's end, before its Updates, with any node's they make true (stage 3); a relationship's crossing
    // across the step read from the states before the step's resets, each node's before its last substep's.
    if (hasRelationshipCrossings(model)) lines.push(`        applyGlobalResets(${time}, ${vector}, true, &${beforeState});`);
    else if (hasRelationshipResets(model)) lines.push(`        applyGlobalResets(${time}, ${vector});`);
    return lines;
}

export function cppNodeSubstepLines(plan, emitContribution, { nodeLines = [], afterSubstep = [], resets = null, atSubstepStart = [] } = {}) {
    const stateCount = plan.node.states.length;
    const lines = (contributions) => contributionCode(contributions, emitContribution, 'cpp');
    if (!plan.verletKicked) {
        return [
            `        const double nodeTimeStep = globalTimeStep / ${plan.substeps}.0;`,
            `        for (int substep = 0; substep < ${plan.substeps}; ++substep) {`,
            '            const double stepTime = currentTime + substep * nodeTimeStep;',
            ...atSubstepStart,
            `            double derivative[${stateCount}] = {};`,
            lines(plan.contributions),
            ...nodeLines,
            `            for (int index = 0; index < ${stateCount}; ++index) state[index] += nodeTimeStep * derivative[index];`,
            ...afterSubstep,
            resets ? resets.call('currentTime + (substep + 1) * nodeTimeStep') : '',
            '        }'
        ].filter(Boolean).join('\n');
    }
    const groups = verletGroups(plan);
    const block = (time, contributions, after) => [
        '            {',
        `            const double stepTime = ${time};`,
        `            double derivative[${stateCount}] = {};`,
        lines(contributions),
        ...after,
        '            }'
    ].filter(Boolean).join('\n');
    const copy = (target) => `            for (int index = 0; index < ${stateCount}; ++index) ${target}[index] = derivative[index];`;
    const kick = groups.kicked.map((index) => `            state[${index}] += halfStep * (kick[${index}] + held[${index}]);`);
    return [
        `        const double nodeTimeStep = globalTimeStep / ${plan.substeps}.0;`,
        '        const double halfStep = 0.5 * nodeTimeStep;',
        '        // Verlet: the first part in two half steps around a whole step of the second.',
        `        double kick[${stateCount}] = {};`,
        `        double held[${stateCount}] = {};`,
        '        {',
        '        const double stepTime = currentTime;',
        `        double derivative[${stateCount}] = {};`,
        lines(groups.kick),
        copy('kick').replace(/^    /, ''),
        '        }',
        `        for (int substep = 0; substep < ${plan.substeps}; ++substep) {`,
        '            const double startTime = currentTime + substep * nodeTimeStep;',
        groups.held.length ? block('startTime', groups.held, [copy('held')]) : '',
        ...kick,
        block('startTime + halfStep', groups.drift, groups.drifted.map((index) => `            state[${index}] += nodeTimeStep * (derivative[${index}] + held[${index}]);`)),
        block('currentTime + (substep + 1) * nodeTimeStep', groups.kick, [copy('kick')]),
        ...kick,
        ...afterSubstep,
        // A reset at the substep's end: the first part's rates are read again from the states it set.
        resets ? resets.call('currentTime + (substep + 1) * nodeTimeStep', block('currentTime + (substep + 1) * nodeTimeStep', groups.kick, [copy('kick')]).trim()) : '',
        '        }'
    ].filter(Boolean).join('\n');
}

// The same in Python, from `node_time_step` on, indented for a node's block.
function pythonNodeSubstepLines(plan, emitContribution, resets = null) {
    const stateCount = plan.node.states.length;
    const lines = (contributions) => contributions.map(emitContribution).join('\n');
    const groups = verletGroups(plan);
    const kick = groups.kicked.map((index) => `        state[${index}] += half_step * (kick[${index}] + held[${index}])`);
    const outdent = (text) => text.split('\n').map((line) => line.replace(/^    /, '')).join('\n');
    return [
        `    node_time_step = global_time_step / ${plan.substeps}`,
        '    half_step = 0.5 * node_time_step',
        '    # Verlet: the first part in two half steps around a whole step of the second.',
        '    step_time = current_time',
        `    derivative = [0.0] * ${stateCount}`,
        groups.kick.length ? outdent(lines(groups.kick)) : '',
        '    kick = derivative',
        `    held = [0.0] * ${stateCount}`,
        `    for substep in range(${plan.substeps}):`,
        '        start_time = current_time + substep * node_time_step',
        ...(groups.held.length ? ['        step_time = start_time', `        derivative = [0.0] * ${stateCount}`, lines(groups.held), '        held = derivative'] : []),
        ...kick,
        '        step_time = start_time + half_step',
        `        derivative = [0.0] * ${stateCount}`,
        lines(groups.drift),
        ...groups.drifted.map((index) => `        state[${index}] += node_time_step * (derivative[${index}] + held[${index}])`),
        '        step_time = current_time + (substep + 1) * node_time_step',
        `        derivative = [0.0] * ${stateCount}`,
        lines(groups.kick),
        '        kick = derivative',
        ...kick,
        // A reset at the substep's end: the first part's rates are read again from the states it set.
        ...(resets ? [
            resets.call('current_time + (substep + 1) * node_time_step', [
                '            step_time = current_time + (substep + 1) * node_time_step',
                `            derivative = [0.0] * ${stateCount}`,
                lines(groups.kick).split('\n').map((line) => `    ${line}`).join('\n'),
                '            kick = derivative'
            ].join('\n'))
        ] : [])
    ].filter(Boolean).join('\n');
}

// Same order as the engine: an algebraic state bound by another algebraic term is computed first.
export function mathJsonSymbols(expression, symbols = new Set()) {
    if (Array.isArray(expression)) expression.slice(1).forEach((argument) => mathJsonSymbols(argument, symbols));
    else if (typeof expression === 'string' && !['True', 'False'].includes(expression) && !Number.isFinite(Number(expression))) symbols.add(expression);
    return symbols;
}

function orderAlgebraicTasks(plan) {
    // A node solving its rings at once (numerics.settleRings "solve"; stage 6): its rings found by Newton, each written as one block.
    if (plan.node.numerics?.settleRings === 'solve') {
        const ordered = solvedUpdateRings(plan);
        if (ordered) return ordered;
    }
    const byOutput = new Map(plan.algebraic.map((task) => [task.outputStateId, task]));
    const ordered = [];
    const visiting = new Set();
    const done = new Set();
    const visit = (task) => {
        if (done.has(task)) return;
        if (visiting.has(task)) throw new LocalizedError('codeExport.algebraicCycle', { node: plan.node.name });
        visiting.add(task);
        for (const stateId of task.boundStateIds) {
            const dependency = byOutput.get(stateId);
            if (dependency && dependency !== task) visit(dependency);
        }
        visiting.delete(task);
        done.add(task);
        ordered.push(task);
    };
    plan.algebraic.forEach(visit);
    return ordered;
}

// A settling node's own Update terms in the engine's order when some of them form a ring (docs/proposals/algebraicConstraints.md, Settled
// Updates solved by Newton): the terms as the engine stores them (a depth-first order that keeps a ring in the order it is found in,
// executionPlan.cpp's algebraicTasks), then grouped as its settling groups are (each ring, or a term reading itself, one group; the groups in
// dependency order, the one holding the earliest term first among those ready). Each ring's terms carry `updateRing`: its states (the node's
// own, in their order), each term's column, the terms reading each state, and its Newton limit. Null when no ring is there, the terms then
// ordered as before. Refused by name: a ring holding a program's term (its value cannot be differenced here), or one whose state a term
// outside it also sets.
function solvedUpdateRings(plan) {
    const tasks = plan.algebraic;
    const writers = new Map();
    tasks.forEach((task, index) => {
        if (!writers.has(task.outputStateId)) writers.set(task.outputStateId, []);
        writers.get(task.outputStateId).push(index);
    });
    const visitState = new Array(tasks.length).fill(0);
    const order = [];
    const visit = (index) => {
        if (visitState[index]) return;
        visitState[index] = 1;
        for (const stateId of tasks[index].boundStateIds) {
            if (stateId === tasks[index].outputStateId) continue;
            for (const writer of writers.get(stateId) ?? []) visit(writer);
        }
        visitState[index] = 2;
        order.push(index);
    };
    tasks.forEach((_, index) => visit(index));
    const stepTasks = order.map((index) => tasks[index]);
    const count = stepTasks.length;
    const stepWriters = new Map();
    stepTasks.forEach((task, local) => {
        if (!stepWriters.has(task.outputStateId)) stepWriters.set(task.outputStateId, []);
        stepWriters.get(task.outputStateId).push(local);
    });
    // after[w]: the terms reading what term w sets.
    const after = Array.from({ length: count }, () => []);
    const readsItself = new Array(count).fill(false);
    stepTasks.forEach((task, local) => {
        for (const stateId of task.boundStateIds) {
            for (const writer of stepWriters.get(stateId) ?? []) {
                if (writer === local) readsItself[local] = true;
                else if (!after[writer].includes(local)) after[writer].push(local);
            }
        }
    });
    // Strongly connected sets (Tarjan's).
    const component = new Array(count).fill(-1);
    const indexOf = new Array(count).fill(-1);
    const low = new Array(count).fill(0);
    const onStack = new Array(count).fill(false);
    const stack = [];
    const components = [];
    let next = 0;
    const strong = (at) => {
        indexOf[at] = low[at] = next++;
        stack.push(at);
        onStack[at] = true;
        for (const to of after[at]) {
            if (indexOf[to] < 0) { strong(to); low[at] = Math.min(low[at], low[to]); } else if (onStack[to]) low[at] = Math.min(low[at], indexOf[to]);
        }
        if (low[at] === indexOf[at]) {
            const members = [];
            let member;
            do { member = stack.pop(); onStack[member] = false; component[member] = components.length; members.push(member); } while (member !== at);
            components.push(members.sort((a, b) => a - b));
        }
    };
    for (let local = 0; local < count; local += 1) if (indexOf[local] < 0) strong(local);
    const isRing = (members) => members.length > 1 || readsItself[members[0]];
    if (!components.some(isRing)) return null;
    // The sets in dependency order, the one with the earliest term first among those ready.
    const successors = components.map(() => new Set());
    const waiting = components.map(() => 0);
    for (let local = 0; local < count; local += 1) {
        for (const to of after[local]) {
            if (component[to] !== component[local] && !successors[component[local]].has(component[to])) {
                successors[component[local]].add(component[to]);
                waiting[component[to]] += 1;
            }
        }
    }
    const ready = components.map((members, set) => set).filter((set) => !waiting[set]);
    const ordered = [];
    const limit = Math.min(Number.isSafeInteger(plan.node.updatesLimit) && plan.node.updatesLimit > 0 ? plan.node.updatesLimit
        : Number.isSafeInteger(plan.node.settleRingLimit) && plan.node.settleRingLimit > 0 ? plan.node.settleRingLimit : 1000, 50);
    const localOf = new Map(plan.node.states.map((state, index) => [state.id, index]));
    while (ready.length) {
        ready.sort((a, b) => components[a][0] - components[b][0]);
        const set = ready.shift();
        const members = components[set];
        if (isRing(members)) {
            const ringTasks = members.map((local) => stepTasks[local]);
            if (ringTasks.some((task) => task.implementation || task.program)) throw new LocalizedError('codeExport.solvedRingProgram', { node: plan.node.name });
            const stateIds = [...new Set(ringTasks.map((task) => task.outputStateId))].sort((a, b) => localOf.get(a) - localOf.get(b));
            if (stateIds.some((stateId) => (stepWriters.get(stateId) ?? []).some((writer) => !members.includes(writer)))) {
                throw new LocalizedError('codeExport.solvedRingShared', { node: plan.node.name });
            }
            const column = new Map(stateIds.map((stateId, index) => [stateId, index]));
            const readers = stateIds.map((stateId) => ringTasks.flatMap((task, at) => (task.boundStateIds.includes(stateId) ? [at] : [])));
            const ring = {
                tasks: ringTasks, states: stateIds.map((stateId) => localOf.get(stateId)), columns: ringTasks.map((task) => column.get(task.outputStateId)), readers, limit,
                names: stateIds.map((stateId) => `${plan.node.name} · ${plan.node.states[localOf.get(stateId)].name ?? plan.node.states[localOf.get(stateId)].symbol}`)
            };
            for (const task of ringTasks) task.updateRing = ring;
            ordered.push(...ringTasks);
        } else {
            ordered.push(stepTasks[members[0]]);
        }
        for (const following of successors[set]) if (!--waiting[following]) ready.push(following);
    }
    return ordered;
}

// A parameter's stored schedule as a table: { hold, times, values }, checked as the engine checks it.
function compileStoredSchedule(parameter) {
    const { interpolation = 'linear', samples } = parameter.schedule;
    if (interpolation !== 'linear' && interpolation !== 'hold') throw new LocalizedError('codeExport.scheduleInterpolation', { parameter: parameter.name ?? parameter.symbol });
    if (!Array.isArray(samples) || !samples.length) throw new LocalizedError('codeExport.scheduleEmpty', { parameter: parameter.name ?? parameter.symbol });
    const times = [];
    const values = [];
    for (const sample of samples) {
        if (!Array.isArray(sample) || sample.length !== 2 || !sample.every(Number.isFinite) || (times.length && !(sample[0] > times.at(-1)))) {
            throw new LocalizedError('codeExport.scheduleSamples', { parameter: parameter.name ?? parameter.symbol });
        }
        times.push(sample[0]);
        values.push(sample[1]);
    }
    return { hold: interpolation === 'hold', times, values, label: parameter.symbol };
}

// The lookup the engine's evaluateParameterSchedule() performs (executionPlan.cpp): edge-held
// outside the samples, then held or linearly interpolated, found by binary search.
export function cppScheduleLines(model) {
    if (!model.schedules.length) return '';
    const tables = model.schedules.map((schedule, index) => [
        `// ${schedule.label}: ${schedule.times.length} samples, ${schedule.hold ? 'held' : 'linear'}`,
        `const double scheduleTimes${index}[] = { ${schedule.times.map(doubleLiteral).join(', ')} };`,
        `const double scheduleValues${index}[] = { ${schedule.values.map(doubleLiteral).join(', ')} };`
    ].join('\n'));
    return [
        '// Stored parameter schedules (sharedParameters[].schedule): the parameter follows these samples over time.',
        'struct ParameterScheduleTable { const double* times; const double* values; std::size_t count; bool hold; };',
        ...tables,
        `const ParameterScheduleTable parameterSchedules[] = { ${model.schedules.map((schedule, index) => `{ scheduleTimes${index}, scheduleValues${index}, ${schedule.times.length}, ${schedule.hold} }`).join(', ')} };`,
        'inline double scheduleValue(std::size_t index, double time) {',
        '    const ParameterScheduleTable& schedule = parameterSchedules[index];',
        '    if (time <= schedule.times[0]) return schedule.values[0];',
        '    if (time >= schedule.times[schedule.count - 1]) return schedule.values[schedule.count - 1];',
        '    const std::size_t upper = static_cast<std::size_t>(std::upper_bound(schedule.times, schedule.times + schedule.count, time) - schedule.times);',
        '    if (schedule.hold) return schedule.values[upper - 1];',
        '    const double fraction = (time - schedule.times[upper - 1]) / (schedule.times[upper] - schedule.times[upper - 1]);',
        '    return schedule.values[upper - 1] + fraction * (schedule.values[upper] - schedule.values[upper - 1]);',
        '}',
        ''
    ].join('\n');
}

function pythonScheduleLines(model) {
    if (!model.schedules.length) return '';
    const literal = (value) => (Number.isInteger(value) ? `${value}.0` : doubleLiteral(value));
    return [
        '# Stored parameter schedules (sharedParameters[].schedule): the parameter follows these samples over time.',
        'PARAMETER_SCHEDULES = [',
        ...model.schedules.map((schedule) => `    (${schedule.hold ? 'True' : 'False'}, [${schedule.times.map(literal).join(', ')}], [${schedule.values.map(literal).join(', ')}]),  # ${schedule.label}`),
        ']',
        '',
        '',
        'def schedule_value(index, time):',
        '    hold, times, values = PARAMETER_SCHEDULES[index]',
        '    if time <= times[0]:',
        '        return values[0]',
        '    if time >= times[-1]:',
        '        return values[-1]',
        '    upper = bisect.bisect_right(times, time)',
        '    if hold:',
        '        return values[upper - 1]',
        '    fraction = (time - times[upper - 1]) / (times[upper] - times[upper - 1])',
        '    return values[upper - 1] + fraction * (values[upper] - values[upper - 1])',
        '',
        ''
    ].join('\n');
}

// A parameter's symbol entry: its value, or, when it follows a stored schedule, a lookup of that schedule at `time`
// ('start' of the substep, or 'algebraic' for a setsValue term's instant). `parameter` is also exposed on the entry
// (beyond text/comment) so a caller that cares about liveness -- fmiCodeGen.mjs, which exposes a live parameter as a
// real FMI input rather than baking it, unlike this module's own C++/Python export -- can tell without re-deriving
// the binding. Existing callers only read text/comment.
function parameterSymbol(parameter, time, schedules) {
    if (parameter.schedule) {
        const scheduleKey = parameter.scheduleKey ?? `parameter:${parameter.id}`;
        if (!schedules.byKey.has(scheduleKey)) {
            schedules.byKey.set(scheduleKey, schedules.list.length);
            schedules.list.push(compileStoredSchedule(parameter));
        }
        const schedule = schedules.byKey.get(scheduleKey);
        // `text` is the C++ form, read directly by provider input lists; symbolText() gives either language.
        return { schedule, scheduleTime: time, text: scheduleCalls.cpp(schedule, time), comment: `${parameter.symbol} (follows a schedule)`, parameter }; // i18n-ignore: a comment in the exported code
    }
    return { text: doubleLiteral(parameter.value), comment: parameter.symbol, parameter };
}

function buildContribution(spec, stateRecord, schedules) {
    const { entityLabel, entity, ownerPlan, alwaysLocal, algebraic = false, bindings, outputStateId, mathJson, implementation, negate, parameters, identifierField, owner, editorTarget = null } = spec;
    // When its time and scheduled parameters are read: a reset's at its instant (docs/proposals/resetAtEvent.md).
    const timeKind = spec.time ?? (algebraic ? 'algebraic' : 'start');
    const outputLocalIndex = ownerPlan.localIndexByStateId.get(outputStateId);
    if (outputLocalIndex === undefined) throw new Error(`The ${entityLabel} targets a state that is not on its own node.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
    const symbols = new Map();
    for (const binding of bindings ?? []) {
        const key = binding[identifierField];
        if (binding.kind === 'time') {
            // Language-specific, resolved by symbolTexts(): substep start for a derivative, end
            // for an algebraic term -- the same instants the engine uses.
            symbols.set(key, { time: timeKind, comment: 'simulation time', unit: 's' });
            continue;
        }
        if (binding.kind === 'parameter') {
            const parameter = (parameters ?? []).find((item) => item.id === binding.parameterId);
            if (!parameter) throw new Error(`The ${entityLabel} has an unresolved parameter binding.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            symbols.set(key, { ...parameterSymbol(parameter, timeKind, schedules), unit: parameter.unit ?? '' });
        } else {
            const record = stateRecord.get(binding.stateId);
            if (!record) throw new Error(`The ${entityLabel} references a disabled or missing state.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            const isLocal = alwaysLocal || binding.nodeId === ownerPlan.node.id;
            // `globalIndex`: the state's place in the program's state vector, which the stiff methods' exact Jacobian differentiates by.
            symbols.set(key, isLocal
                ? { text: `state[${ownerPlan.localIndexByStateId.get(binding.stateId)}]`, comment: `${ownerPlan.node.name}.${record.state.name}`, unit: record.state.unit ?? '', globalIndex: record.globalIndex }
                : { text: `snapshot[${record.globalIndex}]`, comment: `${record.node.name}.${record.state.name}`, unit: record.state.unit ?? '', globalIndex: record.globalIndex });
        }
    }
    // A provider may read any state it binds; an equation only the ones it uses (the node editor
    // binds all of a node's states to each source term).
    const used = implementation ? null : mathJsonSymbols(mathJson);
    const boundStateIds = (bindings ?? [])
        .filter((binding) => (binding.kind === 'state' || binding.kind === undefined) && (!used || used.has(binding[identifierField])))
        .map((binding) => binding.stateId);
    // A program's bindings to states, by key: what Stiff's Jacobian structure reads (narrowed by its declared dependencies).
    const stateBindings = (bindings ?? []).filter((binding) => binding.kind === 'state' || binding.kind === undefined)
        .map((binding) => ({ key: binding[identifierField], stateId: binding.stateId }));
    return { entityLabel, entity, outputStateId, outputLocalIndex, negate, symbols, mathJson, implementation, boundStateIds, algebraic, stateBindings,
        outputUnit: stateRecord.get(outputStateId)?.state.unit ?? '', programOwner: implementation ? owner : null, plan: ownerPlan, editorTarget,
        arrayId: spec.arrayId ?? null };
}

// A node's terms as code, each as `emit` writes it: a relationship array's members' equations, alike but for their states and values, as
// one loop (src/arrayLoops.mjs); a program's, and every term of a model without arrays, as it is.
function contributionCode(contributions, emit, language) {
    if (!contributions.some((c) => c.patternLoop)) {
        return loopedLines(contributions.map((contribution) => ({
            key: contribution.implementation ? null : contribution.arrayId ?? null,
            lines: emit(contribution).split('\n')
        })), language).join('\n');
    }
    const operators = language === 'python' ? pythonOperators : cppOperators;
    const emitExpr = (mathJson, texts, ops) => emitExpression(compileExpressionNode(mathJson), texts, ops);
    const out = [];
    let batch = [];
    const flush = () => {
        if (!batch.length) return;
        out.push(...loopedLines(batch.map((contribution) => ({
            key: contribution.implementation ? null : contribution.arrayId ?? null,
            lines: emit(contribution).split('\n')
        })), language));
        batch = [];
    };
    for (const c of contributions) {
        if (c.patternLoop?.program) {
            flush();
            out.push(...arrayProgramContributionLines(c, emit, language));
        } else if (c.patternLoop) {
            flush();
            out.push(...emitPatternContribution(c, language, { emitExpr, operators, doubleLiteral }));
        } else {
            batch.push(c);
        }
    }
    flush();
    return out.join('\n');
}

// A node's term of an array's program: each of the node's members, in the pattern's order, from a table of [the other end's place, the
// member's index, its index among the active members, 1 when the node is the target], written as `emit` writes the expanded model's
// relationship at that end, its instance the member's.
function arrayProgramContributionLines(contribution, emit, language) {
    const loop = contribution.patternLoop;
    const py = language === 'python';
    const entries = patternEntries(loop.arrayPlan, loop.nodePos, loop);
    if (!entries.length) return [];
    const name = py ? `array_program_${loop.arrayIndex}_node_${loop.nodePos}` : `arrayProgram${loop.arrayIndex}Node${loop.nodePos}`;
    const flat = entries.flat();
    const rows = [];
    for (let at = 0; at < flat.length; at += 32) rows.push(flat.slice(at, at + 32).join(', ')); // i18n-ignore: values in the generated code
    const [k, row] = py ? ['array_member', 'array_row'] : ['arrayMember', 'arrayRow'];
    const field = (index) => `${row}[${index}]`;
    const fields = { other: field(0), member: field(1), active: field(2) };
    const body = (ownEnd) => emit(arrayMemberTask(contribution, language, fields, ownEnd)).split('\n');
    const roles = [...new Set(entries.map((entry) => entry[3]))];
    const indented = (lines, by) => lines.map((line) => `${by}${line}`);
    if (py) {
        return [
            `        ${name} = (`, ...rows.map((row) => `            ${row},`), '        )',
            `        for ${k} in range(${entries.length}):`,
            `            ${row} = ${name}[4 * ${k}:4 * ${k} + 4]`,
            ...(roles.length === 1 ? indented(body(roles[0] ? 'target' : 'source'), '    ')
                : [`            if ${field(3)}:`, ...indented(body('target'), '        '), '            else:', ...indented(body('source'), '        ')])
        ];
    }
    return [
        `        static const std::size_t ${name}[${flat.length}] = {`, ...rows.map((row, at) => `            ${row}${at < rows.length - 1 ? ',' : ''}`), '        };',
        `        for (std::size_t ${k} = 0; ${k} < ${entries.length}; ++${k}) {`,
        `            const std::size_t* const ${row} = ${name} + 4 * ${k};`,
        ...(roles.length === 1 ? indented(body(roles[0] ? 'target' : 'source'), '    ')
            : [`            if (${field(3)}) {`, ...indented(body('target'), '        '), '            } else {', ...indented(body('source'), '        '), '            }']),
        '        }'
    ];
}

function buildNodeProvider(plan, stateRecord, schedules, updateStateIds = new Set()) {
    const implementation = plan.node.implementation;
    const symbols = new Map();
    for (const binding of implementation.bindings ?? []) {
        // A shared parameter, baked into the binding by resolveSharedParameters, read at the substep's start.
        if (binding.kind === 'parameter') {
            if (!binding.parameter) throw new Error(`The computational-node provider on node "${plan.node.name}" binds a parameter that is not a shared one.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
            symbols.set(binding.key, { ...parameterSymbol(binding.parameter, 'start', schedules), unit: binding.parameter.unit ?? '' });
            continue;
        }
        if (binding.kind === 'time') {
            symbols.set(binding.key, { time: 'start', comment: 'simulation time', unit: 's' });
            continue;
        }
        const record = stateRecord.get(binding.stateId);
        if (!record) throw new Error(`The computational-node provider on node "${plan.node.name}" references a disabled or missing state.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        // Its own node's state as the node advances, another node's from the step's snapshot, as the engine reads them.
        const localIndex = plan.localIndexByStateId.get(binding.stateId);
        symbols.set(binding.key, localIndex !== undefined
            ? { text: `state[${localIndex}]`, comment: `${plan.node.name}.${record.state.name}`, unit: record.state.unit ?? '' }
            : { text: `snapshot[${record.globalIndex}]`, comment: `${record.node.name}.${record.state.name}`, unit: record.state.unit ?? '' });
    }
    const outputs = (implementation.outputs ?? []).map((output) => {
        const localIndex = plan.localIndexByStateId.get(output.stateId);
        if (localIndex === undefined) throw new Error(`A computational-node provider output on node "${plan.node.name}" targets a state not on this node.`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        // A program in the current format sets an Update state (the file's kind, or setsValue) at the update instant.
        const update = implementation.providerApiVersion === 2 && updateStateIds.has(Number(output.stateId));
        return { key: output.key, localIndex, setsValue: output.setsValue === true || update, unit: stateRecord.get(output.stateId)?.state.unit ?? '',
            globalIndex: stateRecord.get(output.stateId)?.globalIndex };
    });
    const stateBindings = (implementation.bindings ?? []).filter((binding) => binding.kind !== 'parameter' && binding.kind !== 'time')
        .map((binding) => ({ key: binding.key, stateId: binding.stateId }));
    return { entityLabel: `computational-node provider on node "${plan.node.name}"`, entity: messagePart('codeExport.entity.nodeProvider', { node: plan.node.name }), implementation, symbols, outputs, plan, stateBindings, isNodeProvider: true, // i18n-ignore: entityLabel names the part in the exported code's comments and in bug errors
        programOwner: { id: plan.node.id, text: `node ${plan.node.name}`, seed: implementation.seed ?? 0 }, editorTarget: { targetType: 'node', nodeId: plan.node.id } };
}

// Whether a relationship array's term reaches an algebraic or found state: its output's state (named `source.x`/`target.x`, or its symbol; a
// node's first state when it names none) on any member's node at either end (a two-way array adds to both).
function arrayReachesInstant(record, def, allNodesById, instantIds) {
    const output = def.implementation?.output ?? def.equationModel?.output ?? {};
    const named = typeof output.stateId === 'string' ? /^(?:source|target)\.(.+)$/.exec(output.stateId)?.[1] : null;
    const symbol = named ?? output.symbol ?? null;
    for (const member of arrayMembers(record)) {
        for (const nodeId of [member.source, member.target]) {
            const node = allNodesById.get(nodeId);
            const state = symbol ? node?.states.find((item) => item.symbol === symbol) : node?.states[0];
            if (state && instantIds.has(Number(state.id))) return true;
        }
    }
    return false;
}

// A node's program in the current format whose outputs reach algebraic states without setting them: each such output a part of its state's
// residual, in the residual's unit (its parts'), not converted (executionPlan.cpp marks it `residual` and clears its unit), after the node's
// equations' parts (evaluateResidualNode in engine/src/instantSystem.cpp), reading the states it binds narrowed by what the output declares
// it depends on. Marked on the node's program (`residual`, which its stage evaluation leaves out) and returned as parts of their own:
// `nodeOutput` the output's place among the program's outputs, `task` the node's program, `program` its declarations.
function nodeProgramResidualParts(plan, instantIds, stateRecord) {
    const task = plan.nodeProvider;
    const implementation = plan.node.implementation;
    if (!task || programSourceVersion(implementation.kind, implementation.source) !== 2) return [];
    const declared = programDeclarations(implementation.kind, implementation.source);
    const bindings = implementation.bindings ?? [];
    // The bindings' symbols as a part's: a state's its place in the whole vector (`globalIndex`), so the instant system reads its values.
    const symbols = new Map([...task.symbols].map(([key, symbol]) => {
        const binding = bindings.find((item) => item.key === key);
        const record = binding && binding.kind !== 'parameter' && binding.kind !== 'time' ? stateRecord.get(binding.stateId) : null;
        return [key, record ? { ...symbol, globalIndex: record.globalIndex } : symbol];
    }));
    const parts = [];
    (implementation.outputs ?? []).forEach((output, index) => {
        const exported = task.outputs[index];
        if (exported.setsValue || !instantIds.has(Number(output.stateId))) return;
        exported.residual = true;
        exported.unit = '';
        const dependsOn = declared.outputs.find((port) => port.key === output.key)?.dependsOn;
        const boundStateIds = bindings.filter((binding) => binding.kind !== 'parameter' && binding.kind !== 'time' && (!dependsOn || dependsOn.includes(binding.key)))
            .map((binding) => binding.stateId);
        parts.push({ entityLabel: `${task.entityLabel}, output '${output.key}'`, entity: task.entity, outputStateId: output.stateId, outputLocalIndex: exported.localIndex, // i18n-ignore: names the part in the exported code's comments
            negate: false, symbols, mathJson: null, implementation, boundStateIds, algebraic: false, stateBindings: [], outputUnit: '', programOwner: null, plan,
            nodeOutput: index, outputKey: output.key, dependsOn: dependsOn ?? null, task, program: declared });
    });
    return parts;
}

// ---- provider blocking + registry: validates every provider-bearing entity up front (no partial
// output is ever emitted) and assigns each a stable, collision-free instance name. ----

// `olderCppNodePrograms`: an FMU writes a C++ node program in the older format (version 1) under Euler, node by node, as the engine runs it
// (emitCppNodeProvider); a standalone C++ export does not write one yet. `fmu`: the refusal of a Python program says why an FMU cannot
// carry it. Either refusal names the program and carries where it is (editorTarget), for the dialog's Write it in C++ ›.
export function collectProviders(model, kind, { olderCppNodePrograms = false, fmu = false } = {}) {
    const providers = [];
    const visit = (owner, nodeProgram = false) => {
        if (!owner.implementation) return;
        const providerKind = owner.implementation.kind;
        if (providerKind === 'plugin') {
            throw new LocalizedError('codeExport.pluginProvider', { entity: owner.entity });
        }
        if (providerKind !== 'cpp' && providerKind !== 'python') {
            throw new Error(`The ${owner.entityLabel} has an unrecognized provider kind "${providerKind}".`); // i18n-ignore: the model passed validation before this: a bug if a person ever meets it
        }
        // A program in the current program format (version 2): one instance, kept as the engine keeps it (programEntries), converted
        // at its ports. A term's program has one output; a node's program may have several.
        if (programSourceVersion(providerKind, owner.implementation.source) === 2) {
            const declared = programDeclarations(providerKind, owner.implementation.source);
            if (!nodeProgram && (declared.node || declared.outputs.length !== 1)) {
                throw new LocalizedError('codeExport.programSeveralOutputs', { entity: owner.entity });
            }
            owner.program = declared;
        }
        // A Python program in C++ code or an FMU: never translated (docs/proposals/oneCompilerEveryPlatform.md, recommendation 13); the
        // way through is a C++ version of it, written beside it in the code editor.
        if (providerKind === 'python' && kind === 'cpp') {
            throw new LocalizedError(fmu ? 'fmiExport.pythonProgram' : 'codeExport.pythonProgram', { entity: owner.entity, ...(owner.editorTarget ?? {}) });
        }
        if (providerKind !== kind) {
            throw new LocalizedError('codeExport.otherLanguage', { entity: owner.entity, language: providerKind === 'cpp' ? 'C++' : 'Python', requested: kind === 'cpp' ? 'C++' : 'Python' });
        }
        // The far end of a two-way relationship written as a program in the current format is the same program, one instance.
        if (owner.program && owner.negate) return;
        // An array's program is written once, its first node's term standing for the array (shareProgramInstances).
        if (owner.patternLoop?.program) {
            const arrayPlan = owner.patternLoop.arrayPlan;
            arrayPlan.programProvider ??= owner;
            if (arrayPlan.programProvider !== owner) return;
        }
        providers.push(owner);
    };
    for (const plan of model.nodePlans) {
        for (const contribution of [...plan.algebraic, ...plan.contributions]) visit(contribution);
        // A term's or a relationship's program onto an algebraic state: a part of its residual (a node's program's outputs onto one are its
        // node's program's, visited below).
        for (const part of plan.residualParts ?? []) if (part.nodeOutput === undefined) visit(part);
        if (plan.nodeProvider) {
            const current = programSourceVersion(plan.nodeProvider.implementation.kind, plan.nodeProvider.implementation.source) === 2;
            // A Python one is refused as any program in another language is (visit, below).
            if (kind === 'cpp' && !current && plan.nodeProvider.implementation.kind === 'cpp' && !olderCppNodePrograms) {
                throw new LocalizedError('codeExport.noCppEquivalent', { node: plan.node.name, nodeId: plan.node.id });
            }
            visit(plan.nodeProvider, true);
            if (current && plan.verletKicked) throw new LocalizedError('codeExport.verletProgram', { node: plan.node.name });
        }
    }
    return providers;
}

export function stripLeadingCppInclude(source) {
    return source.replace(/^#include\s*<konjugate\/relationshipProvider\.hpp>\s*\n/, '');
}

function pythonProviderClassName(source, entity) {
    const match = source.match(/^class\s+(\w+)\s*\(\s*(RelationshipProvider|NodeProvider)\s*\)\s*:/m);
    if (!match) throw new LocalizedError('codeExport.noProviderClass', { entity });
    return { className: match[1], baseClassName: match[2], pattern: new RegExp(`\\bclass\\s+${match[1]}\\s*\\(`) };
}

const parallelismModes = ['serial', 'openmp', 'stdThread', 'mpi'];

// A model with an FMU node cannot be exported yet (FMI review #8): said by the node's name, before anything else is looked at, in every
// export (C++, Python and an FMU). A switched-off FMU node is not run, and does not stop the export.
export function refuseFmuNodes(document) {
    const node = (document.nodes ?? []).find((item) => item.enabled !== false && item.implementation?.kind === 'fmi');
    if (node) throw new LocalizedError('codeExport.fmuNode', { node: node.name });
}

// Found states and conditions that do not pair up (too few conditions, or too many) are refused with the engine's own messages
// (engine/src/conditionPlan.cpp), which src/conditions.mjs conditionGroups counts as the engine's plan does.
function refuseUnmatchedConditions(nodes, edges) {
    // As the engine reads them since index reduction: an equation reaching no unknown differentiated until it does.
    const groups = conditionGroups(nodes, edges, balanceReads(nodes, edges), { differentiate: true, differentiatedReads: balanceReads(nodes, edges, { used: true }) });
    const nodeNames = new Map(nodes.flatMap((node) => (node.states ?? []).map((state) => [Number(state.id), node.name])));
    const conditionName = new Map([...nodes, ...edges].flatMap((owner) => conditionsOf(owner).map((condition) => [condition.id, condition.name || owner.name])));
    for (const group of groups) {
        if (!group.short && !group.extra) continue;
        const names = [...new Set(group.found.map((stateId) => nodeNames.get(Number(stateId))).filter(Boolean))];
        const values = { nodes: names.join(', '), nodesCount: names.length, found: group.found.length, conditions: group.conditions.length };
        if (group.short) throw new LocalizedError('engine.issue.conditionsTooFew', values);
        const owners = group.conditions.map((entry) => conditionName.get(entry.conditionId)).filter(Boolean);
        throw new LocalizedError('engine.issue.conditionsTooMany', { ...values, owners: owners.join(', '), ownersCount: owners.length });
    }
}

export function generateStandaloneProgram(sourceDocument, kind, options = {}) {
    if (kind !== 'cpp' && kind !== 'python') throw new Error(`Unknown export kind "${kind}" -- expected "cpp" or "python".`); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    // Parts in use as their fitted versions, and those it cannot write live that have one, written as their equations (src/fittedLowering.mjs).
    const { document } = fittedForExport(sourceDocument, kind);
    refuseFmuNodes(document);
    resetArrayLoopNames();
    const parallelism = options.parallelism ?? 'serial';
    if (!parallelismModes.includes(parallelism)) {
        throw new Error(`Unknown parallelism option "${parallelism}" -- expected one of ${parallelismModes.join(', ')}.`); // i18n-ignore: for the code calling it (misuse of an API), not for a person
    }
    if (kind === 'python' && parallelism !== 'serial' && parallelism !== 'mpi') {
        throw new LocalizedError('codeExport.pythonParallelism', { parallelism });
    }
    const runConfiguration = (document.runConfigurations ?? []).find((item) => item.id === document.activeRunConfigurationId) ?? document.runConfigurations?.[0];
    // The run configuration's method, refused by name when this version does not know it.
    const method = methodOf(runConfiguration);
    if (!integrationMethod(method)) throw new LocalizedError('codeExport.unknownMethod', { method });
    const wholeModel = method !== 'nodeByNode';
    const model = buildModel(document, { wholeModel });
    const providers = collectProviders(model, kind);
    // Programs in the current format take every stage of a whole-model method, are advanced after every step it accepts, and reject a
    // step they refuse, as the engine calls them (programEntries). What the export does not write yet is refused by name.
    const currentFormat = providers.find((provider) => provider.program);
    for (const { task } of programEntries(model)) {
        if ((isRosenbrock(method) || method === 'bdf') && task.program.ownJacobian) {
            throw new LocalizedError('codeExport.ownJacobian', { entity: task.entity });
        }
        if (task.algebraic && task.program.clock) {
            throw new LocalizedError('codeExport.valueAndClock', { entity: task.entity });
        }
    }
    // A program that remembers is advanced between its node's substeps and at the end of each global step, and under a whole-model method
    // a refusal rejects the step: the export writes these to run in one thread.
    if (currentFormat && parallelism !== 'serial' && (wholeModel || programsRemember(model))) {
        const { task } = programEntries(model).find(({ task: entry, node }) => wholeModel || entry.program.keepsMemory || entry.program.ownInitialize || node);
        throw new LocalizedError('codeExport.oneThread', { entity: task.entity, why: wholeModel ? messagePart('codeExport.oneThread.under', { method: messagePart(`codeExport.method.${method}`) }) : messagePart('codeExport.oneThread.when') });
    }
    if (wholeModel) {
        const nodeProvider = model.nodePlans.find((plan) => plan.nodeProvider && !plan.nodeProvider.program);
        if (nodeProvider) throw new LocalizedError('codeExport.nodeProgramUnder', { node: nodeProvider.node.name, method: messagePart(`codeExport.method.${method}`) });
    }
    const globalTimeStep = runConfiguration?.globalTimeStep ?? 0.01;
    const outputInterval = runConfiguration?.outputInterval ?? globalTimeStep;
    // Event location, as the engine: under Runge–Kutta 4, Adaptive, Stiff and BDF (not Dormand–Prince or Rodas4 with the error control off).
    const locating = method === 'rungeKutta4' || method === 'bdf' || ((isExplicitPair(method) || isRosenbrock(method)) && !runConfiguration?.stepsPerGlobalStep);
    // Resets need their instants located (docs/proposals/resetAtEvent.md): refused, as the engine refuses them, where they would not be.
    if (wholeModel && !locating && hasResets(model)) {
        const withResets = model.nodePlans.find((plan) => plan.resets?.length);
        throw withResets ? new LocalizedError('codeExport.resetsUnlocated', { node: withResets.node.name })
            : new LocalizedError('codeExport.relationshipResetsUnlocated', { name: model.relationshipResets[0]?.nodeName ?? model.patternArrays.find((a) => a.resets.length)?.name });
    }
    const switching = locating ? latchConditions(model) : [];
    // Algebraic and found states (docs/proposals/algebraicConstraints.md): what the export does not write beside them is refused by name.
    const meta = {
        switching,
        globalTimeStep, outputInterval, defaultTargetTime: document.exportDefaultTargetTime ?? 1, parallelism, method, stepsPerGlobalStep: stepsPerGlobalStepOf(runConfiguration),
        // For tests only: 'fused' builds each expression's multiply-adds rounded once (withAsInterpretedDefinition).
        rounding: options.rounding ?? 'engine',
        // Adaptive (Dormand–Prince 5(4)): its tolerances, every state's absolute one (its own where it sets one), and its fixed steps,
        // when a run configuration turns its error control off with steps per global step (0: the error control chooses).
        // Stiff (Rodas4) the same, with what its Jacobian is built from: the states each state's derivative reads, and whether a stage
        // reads the time.
        ...(isExplicitPair(method) || isRosenbrock(method) || method === 'bdf' ? {
            tolerance: toleranceOf(runConfiguration),
            absoluteTolerances: absoluteTolerancesOf(model, toleranceOf(runConfiguration).absolute),
            fixedSteps: runConfiguration?.stepsPerGlobalStep ?? 0
        } : {}),
        ...(isRosenbrock(method) || method === 'bdf' ? { stageReads: stageReadsOf(model), stagesReadTime: stagesReadTime(model) } : {})
    };
    // Algebraic states under Stiff and BDF in the mass-matrix form, where the engine takes it: states of the method's, their rows their
    // residuals, their absolute tolerances at least the relative one (floorAlgebraicTolerances).
    const massMatrix = massMatrixFormOf(model, runConfiguration, method);
    if (massMatrix) {
        meta.massMatrix = massMatrix;
        meta.stageReads = massMatrix.reads;
        const own = new Set(model.nodePlans.flatMap((plan) => plan.node.states.filter((state) => state.numerics?.absoluteTolerance !== undefined)
            .map((state) => model.stateRecord.get(state.id).globalIndex)));
        for (const index of model.instant.unknowns) {
            if (!own.has(index)) meta.absoluteTolerances[index] = Math.max(meta.absoluteTolerances[index], meta.tolerance.relative);
        }
    }
    // The stiff methods' Jacobian exactly, from the equations' derivatives, unless the run asks for finite differences.
    if (meta.stageReads) meta.exactJacobian = exactJacobianOf(model, meta.stageReads, runConfiguration?.jacobian, massMatrix);
    // The instant system's solve settings, as the engine configures them for the run.
    if (model.instant) {
        meta.instant = instantSettingsOf(model, meta, runConfiguration, { errorControlled: isExplicitPair(method) || isRosenbrock(method) || method === 'bdf', tolerance: toleranceOf(runConfiguration), massMatrix: Boolean(massMatrix) });
    }
    return kind === 'cpp' ? generateCpp(model, providers, meta, document) : generatePython(model, providers, meta, document);
}

// The comment lines naming the project's owner, copyright and license (the `ownership` block the host puts on the exported document,
// docs/proposals/modelOwnership.md), or nothing when the project names none. Each ends in a newline, so it can sit inside the header.
function ownershipNotice(document, commentPrefix) {
    const lines = exportNoticeLines(document.ownership);
    return lines.length ? `${lines.map((line) => `${commentPrefix}${line.replace(/[\r\n]+/g, ' ')}`).join('\n')}\n` : '';
}

// A Python string literal's contents for `text`, in ASCII alone: every other character as a \u or \U escape, which
// Python reads back as the character itself, so what the program writes is unchanged. The header names every state on
// one line, and Python 3.9 (still the system Python on macOS) refuses a source line of several thousand bytes with a
// non-ASCII character in it ("Non-UTF-8 code"), which every header has: the dash between a node's name and a state's.
export function pythonStringContents(text) {
    return [...text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')].map((character) => {
        const code = character.codePointAt(0);
        if (code < 0x80) return character;
        return code > 0xffff ? `\\U${code.toString(16).padStart(8, '0')}` : `\\u${code.toString(16).padStart(4, '0')}`;
    }).join('');
}

function csvHeader(model) {
    const columns = ['time (s)'];
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) columns.push(`${plan.node.name} — ${state.name}${state.unit ? ` (${state.unit})` : ''}`);
    }
    return columns.map(csvField).join(',');
}

function stateIndexComment(model, commentPrefix) {
    const lines = [];
    let index = 0;
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) {
            lines.push(`${commentPrefix} snapshot[${index}] / globalState[${index}] = ${plan.node.name}.${state.name}${state.unit ? ` (${state.unit})` : ''}`);
            index += 1;
        }
    }
    return lines.join('\n');
}

function cppRunInstructionLines(parallelism, marker) {
    if (parallelism === 'openmp') {
        return [
            `${marker}How to run this program (OpenMP -- parallel across nodes on one machine):`,
            `${marker}  1. Compile it:`,
            `${marker}       Linux:   c++ -std=c++20 -O2 -fopenmp <this file> -o simulation`,
            `${marker}       macOS:   Xcode's clang++ has no bundled OpenMP -- run "brew install libomp"`,
            `${marker}                once, then (libomp is keg-only, so -I/-L must point at it explicitly):`,
            `${marker}                c++ -std=c++20 -O2 -Xpreprocessor -fopenmp \\`,
            `${marker}                    -I"$(brew --prefix libomp)/include" -L"$(brew --prefix libomp)/lib" -lomp \\`,
            `${marker}                    <this file> -o simulation`,
            `${marker}       Windows: cl /std:c++20 /O2 /openmp <this file>`,
            `${marker}  2. Run it (OMP_NUM_THREADS controls the worker count, e.g. OMP_NUM_THREADS=4):`,
            `${marker}       macOS/Linux: ./simulation`,
            `${marker}       Windows:     simulation.exe`
        ];
    }
    if (parallelism === 'stdThread') {
        return [
            `${marker}How to run this program (std::thread -- parallel across nodes on one machine):`,
            `${marker}  1. Compile it:`,
            `${marker}       macOS/Linux: c++ -std=c++20 -O2 -pthread <this file> -o simulation`,
            `${marker}       Windows (Developer Command Prompt for VS): cl /std:c++20 /O2 <this file>`,
            `${marker}  2. Run it:`,
            `${marker}       macOS/Linux: ./simulation`,
            `${marker}       Windows:     simulation.exe`
        ];
    }
    if (parallelism === 'mpi') {
        return [
            `${marker}How to run this program (MPI -- distributed across ranks/machines):`,
            `${marker}  Needs an MPI implementation installed (e.g. OpenMPI or MPICH).`,
            `${marker}  1. Compile it:  mpic++ -std=c++20 -O2 <this file> -o simulation`,
            `${marker}  2. Run it with the desired number of ranks: mpirun -n 4 ./simulation`,
            `${marker}  Nodes are split into contiguous blocks across ranks by node count, not by`,
            `${marker}  estimated work -- a simple partition, unlike the engine's own METIS/`,
            `${marker}  communication-aware partitioner. Only rank 0 writes the output file.`
        ];
    }
    return [
        `${marker}How to run this program:`,
        `${marker}  1. Compile it:`,
        `${marker}       macOS/Linux (clang or gcc): c++ -std=c++20 -O2 <this file> -o simulation`,
        `${marker}       Windows (Developer Command Prompt for VS): cl /std:c++20 /O2 <this file>`,
        `${marker}  2. Run it:`,
        `${marker}       macOS/Linux: ./simulation`,
        `${marker}       Windows:     simulation.exe`
    ];
}

function pythonRunInstructionLines(parallelism, marker) {
    if (parallelism === 'mpi') {
        return [
            `${marker}How to run this program (MPI -- distributed across ranks/machines):`,
            `${marker}  Needs mpi4py ("pip install mpi4py") and a system MPI implementation (e.g.`,
            `${marker}  OpenMPI or MPICH) -- mpi4py links against whichever MPI your "mpirun" points to.`,
            `${marker}  Run it with the desired number of ranks: mpirun -n 4 python3 <this file>`,
            `${marker}  Nodes are split into contiguous blocks across ranks by node count, not by`,
            `${marker}  estimated work -- a simple partition, unlike the engine's own METIS/`,
            `${marker}  communication-aware partitioner. Only rank 0 writes the output file.`
        ];
    }
    return [
        `${marker}How to run this program:`,
        `${marker}  macOS/Linux: python3 <this file>`,
        `${marker}  Windows:     python <this file>`
    ];
}

function runInstructions(kind, meta, marker) {
    const lines = kind === 'cpp' ? cppRunInstructionLines(meta.parallelism ?? 'serial', marker) : pythonRunInstructionLines(meta.parallelism ?? 'serial', marker);
    lines.push( // i18n-ignore: generated code, which stays English
        `${marker}Optional flags on either platform: --target-time <seconds> (default ${doubleLiteral(meta.defaultTargetTime)}), --output <path> (default results.csv)`
    );
    return lines.join('\n');
}

function initialStateLiterals(model) {
    return Array.from(model.stateRecord.values()).map((record) => doubleLiteral(record.state.initialValue ?? 0)).join(', ');
}

// Prefix sums of per-node state counts, e.g. node state counts [1, 2, 1] -> [0, 1, 3, 4]: node i
// owns global state indices [offsets[i], offsets[i + 1]). Only used by MPI's dispatch, where it is
// what makes a single contiguous-block partition (by node order) correspond to a contiguous
// global-state-index range per rank, which is what lets one MPI_Allgatherv reconcile the whole
// state vector each step instead of needing an indexed/scattered exchange.
function nodeStateOffsetLiterals(model) {
    const offsets = [0];
    let running = 0;
    for (const plan of model.nodePlans) {
        running += plan.node.states.length;
        offsets.push(running);
    }
    return offsets.join(', ');
}

function commentLines(symbols, prefix, marker) {
    return Array.from(symbols, ([key, value]) => `${prefix}${marker} ${key} <- ${value.comment}`);
}

// ---- C++ ----

export function emitCppRegularContribution(contribution) {
    const expression = emitExpression(compileExpressionNode(contribution.mathJson), symbolTexts(contribution.symbols, 'cpp'), cppOperators);
    return [
        '        {',
        ...commentLines(contribution.symbols, '            ', '//'),
        `            double contributionValue = ${expression};`,
        contribution.negate ? '            contributionValue = -contributionValue;' : '',
        '            if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");',
        `            derivative[${contribution.outputLocalIndex}] += contributionValue;`,
        '        }'
    ].filter(Boolean).join('\n');
}

// The Updates worked out once per step (oncePerStepPlan), after every node has stepped, as the engine's applyUpdates does: every one
// reads `read` (the states as the step left them, a settling node's Updates as they were at its start) and the step's end time; each
// state is set to 0 and then the sum of what sets it, in the engine's order. `state` names the program's state vector ("globalState" in
// a standalone program, "state_" in an FMU), `snapshot` the step's start, `time` the step's end: (n + 1)·h in a standalone program, as the
// engine's stepTimeAfter takes it, and the host's time plus its step in an FMU.
export function cppOncePerStepLines(model, { state = 'globalState', indent = '        ', time = '(step + 1) * globalTimeStep' } = {}) {
    if (!model.oncePerStep) return '';
    const { tasks, writes, settled } = model.oncePerStep;
    const inner = `${indent}    `;
    return [
        `${indent}{`,
        `${inner}// Updates worked out once per step: from the states the step reached, the Updates as they were at its start, at its end time.`,
        `${inner}std::vector<double> read = ${state};`,
        ...settled.map((index) => `${inner}read[${index}] = snapshot[${index}];`),
        `${inner}const double algebraicTime = ${time};`,
        ...writes.map((index) => `${inner}${state}[${index}] = 0.0;`),
        ...tasks.flatMap((task) => [
            `${inner}{`,
            ...commentLines(task.symbols, `${inner}    `, '//'),
            `${inner}    double updateValue = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'cpp'), cppOperators)};`,
            task.negate ? `${inner}    updateValue = -updateValue;` : '',
            `${inner}    if (!std::isfinite(updateValue)) throw std::runtime_error("An Update produced a non-finite value.");`,
            `${inner}    ${state}[${task.outputGlobalIndex}] += updateValue;`,
            `${inner}}`
        ].filter(Boolean)),
        `${indent}}`
    ].join('\n');
}

// The same in Python, in the step loop's body.
function pythonOncePerStepLines(model) {
    if (!model.oncePerStep) return '';
    const { tasks, writes, settled } = model.oncePerStep;
    const indent = '        ';
    return [
        `${indent}# Updates worked out once per step: from the states the step reached, the Updates as they were at its start, at its end time.`,
        `${indent}read = list(global_state)`,
        ...settled.map((index) => `${indent}read[${index}] = snapshot[${index}]`),
        `${indent}algebraic_time = (step + 1) * global_time_step`,
        ...writes.map((index) => `${indent}global_state[${index}] = 0.0`),
        ...tasks.flatMap((task) => [
            ...commentLines(task.symbols, indent, '#'),
            `${indent}update_value = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'python'), pythonOperators)}`,
            task.negate ? `${indent}update_value = -update_value` : '',
            `${indent}if not math.isfinite(update_value): raise RuntimeError("An Update produced a non-finite value.")`,
            `${indent}global_state[${task.outputGlobalIndex}] += update_value`
        ].filter(Boolean))
    ].join('\n');
}

// An algebraic state is a plain replacement: g(x, t) from the node's states at one instant.
export function emitCppAlgebraicTask(task, info) {
    const lines = ['        {', ...commentLines(task.symbols, '            ', '//')];
    if (task.program) {
        lines.push(...cppProgramCall(task, info, 'algebraicTime', 'algebraicValue', false));
    } else if (task.implementation) {
        const keys = Array.from(task.symbols.keys());
        const values = keys.map((key) => task.symbols.get(key).text).join(', ') || '0.0';
        const keyLiterals = keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")';
        lines.push(
            `            const double inputValues[] = { ${values} };`,
            `            const std::string_view inputKeys[] = { ${keyLiterals} };`,
            '            konjugate::sdk::v1::OutputCollector outputCollector;',
            `            ${info.instanceVariable}->evaluate({algebraicTime, nodeTimeStep, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, outputCollector);`,
            '            const double algebraicValue = outputCollector.gradient();'
        );
    } else {
        lines.push(`            const double algebraicValue = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'cpp'), cppOperators)};`);
    }
    lines.push(
        '            if (!std::isfinite(algebraicValue)) throw std::runtime_error("An algebraic source term produced a non-finite value.");',
        `            state[${task.outputLocalIndex}] = algebraicValue;`,
        '        }'
    );
    return lines.join('\n');
}

// A node's Update terms as code, in its order, each ring of them solved at once (numerics.settleRings "solve") written as one block.
// `fromInitial`: each ring started from its states' initial values (an FMU settles again at each value a host sets before its first
// step, from the values it settled last, where the engine starts the run afresh).
export function cppAlgebraicTaskLines(plan, providerInfo, { fromInitial = false } = {}) {
    const blocks = [];
    for (let index = 0; index < plan.algebraic.length;) {
        const task = plan.algebraic[index];
        if (task.updateRing) {
            if (fromInitial) blocks.push(...task.updateRing.states.map((local) => `        state[${local}] = ${doubleLiteral(plan.node.states[local].initialValue ?? 0)};`));
            blocks.push(emitCppUpdateRing(task.updateRing));
            index += task.updateRing.tasks.length;
        } else {
            blocks.push(emitCppAlgebraicTask(task, providerInfo.get(task)));
            index += 1;
        }
    }
    return blocks.join('\n');
}

// Whether a model has a ring of Updates solved at once, whose solve needs the Newton block's linear algebra (instantSolve.hpp).
export const hasUpdateRings = (model) => model.nodePlans.some((plan) => plan.algebraic.some((task) => task.updateRing));

// The names a ring's message gives: its states, joined as the engine joins them.
const ringNames = (ring) => (ring.names.length === 1 ? ring.names[0] : `${ring.names.slice(0, -1).join(', ')} and ${ring.names.at(-1)}`);

// A ring of a node's own Update terms solved at once by Newton (constraintExport.mjs, solveUpdateRing), in the node's block: its states
// start from the values they hold (the part a sweep would start from, nothing outside the ring adding to them), each term evaluated with
// the iterate written into `state`.
function emitCppUpdateRing(ring) {
    const n = ring.states.length;
    const names = ringNames(ring);
    return [
        '        {',
        `            // Updates solved at once (numerics.settleRings "solve"): ${names}, found together by Newton as the engine finds them.`,
        `            const auto ringPut = [&](const std::vector<double>& at) { ${ring.states.map((local, index) => `state[${local}] = at[${index}];`).join(' ')} };`,
        '            const auto ringEvaluate = [&](std::size_t step) -> double {',
        '                double ringValue = 0.0;',
        '                switch (step) {',
        ...ring.tasks.flatMap((task, step) => [
            `                    case ${step}: {`,
            ...commentLines(task.symbols, '                        ', '//'),
            `                        ringValue = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'cpp'), cppOperators)};`,
            '                        break;',
            '                    }'
        ]),
        '                    default: break;',
        '                }',
        '                if (!std::isfinite(ringValue)) throw std::runtime_error("An algebraic source term produced a non-finite value.");',
        '                return ringValue;',
        '            };',
        `            const std::vector<double> ringBase(${n}, 0.0);`,
        `            std::vector<double> ringValues = { ${ring.states.map((local, index) => `ringBase[${index}] + (state[${local}] - ringBase[${index}])`).join(', ')} };`,
        `            updateRingNotSettled("${cppStringText(names)}", solveUpdateRing(ringBase, ringValues, { ${ring.columns.join(', ')} }, { ${ring.readers.map((list) => `{ ${list.join(', ')} }`).join(', ')} }, ${ring.limit}, ringPut, ringEvaluate));`,
        '        }'
    ].join('\n');
}

// A node's Update (setsValue) states hold their values from the step's start through all of its
// substeps, and are worked out once after its last update, from the states the step reached at the
// step's end time -- as the engine's applyUpdates does (docs/proposals/ratesAndUpdates.md) -- so what
// the node hands back (and other nodes read next step) agrees with its states. `time` is the step's end: (n + 1)·h in a standalone program,
// as the engine's stepTimeAfter takes it, and the host's time plus its step in an FMU.
export function cppAlgebraicLines(plan, providerInfo, time = '(step + 1) * globalTimeStep') {
    if (!plan.algebraic.length) return '';
    const tasks = cppAlgebraicTaskLines(plan, providerInfo);
    return ['        {', '            // After the last update: the value handed back with the states.', `            const double algebraicTime = ${time};`, tasks, '        }'].join('\n');
}

// Before the first step the engine computes every algebraic state once from the initial states, so
// the first row (and what other nodes read in step 0) agrees with the other initial values, even
// when a parameter it uses was edited after the stored initial value was written.
function cppSettleLines(model, providerInfo) {
    const blocks = model.nodePlans.filter((plan) => plan.algebraic.length).map((plan) => {
        const seed = plan.node.states.map((state) => `globalState[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const commitLines = plan.node.states.map((state, index) => (
            `        globalState[${model.stateRecord.get(state.id).globalIndex}] = state[${index}];`
        )).join('\n');
        return [
            `    // Settle algebraic states: ${plan.node.name}`,
            '    {',
            '        const std::vector<double>& snapshot = globalState;',
            `        double state[${plan.node.states.length}] = { ${seed} };`,
            `        const double nodeTimeStep = globalTimeStep / ${plan.substeps}.0;`,
            '        const double algebraicTime = 0.0;',
            cppAlgebraicTaskLines(plan, providerInfo),
            commitLines,
            '    }'
        ].join('\n');
    });
    return blocks.length ? blocks.join('\n') : null;
}

// A version 2 program's call (docs/proposals/programSdkV2.md): its inputs in its declaration order, converted at the port, its evaluate()
// given the time and nothing else, its output converted into the state's unit.
function cppProgramCall(task, info, timeName, valueName, rate) {
    const { values, output } = programCall(task, task.program, 'cpp', task.outputUnit, rate);
    return [
        values.length ? `            const double programInputs[] = { ${values.join(', ')} };` : '            const double* programInputs = nullptr;',
        `            double ${valueName} = ${task.instance ?? info.instanceVariable}.evaluate(${timeName}, programInputs);`,
        output ? `            ${valueName} = ${valueName} * ${output.scale} + ${output.offset};` : ''
    ].filter(Boolean);
}

// A node's own C++ program in the older format (version 1) at a substep, as the engine evaluates it (executionPlan.cpp,
// evaluateContributionTasksInto): its inputs in its bindings' order, the substep's start time and size; each rate it reports added after
// the node's terms, in the order its outputs are declared (the engine sums by that order, not the order they are reported); each value it
// sets written before the states move, which never touches a state with a rate. A value that is not finite, or a key it does not declare,
// stops the step as it stops the engine's run.
export function emitCppNodeProvider(nodeProvider, info) {
    const keys = Array.from(nodeProvider.symbols.keys());
    const values = keys.map((key) => symbolText(nodeProvider.symbols.get(key), 'cpp')).join(', ') || '0.0';
    const keyLiterals = keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")';
    const outputs = nodeProvider.outputs;
    return [
        '        {',
        ...commentLines(nodeProvider.symbols, '            ', '//'),
        `            const double inputValues[] = { ${values} };`,
        `            const std::string_view inputKeys[] = { ${keyLiterals} };`,
        '            konjugate::sdk::v1::NodeOutputCollector nodeOutputs;',
        `            ${info.instanceVariable}->evaluate({stepTime, nodeTimeStep, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, nodeOutputs);`,
        ...outputs.map((_output, index) => `            double nodeOutput${index} = 0.0; bool nodeOutputReported${index} = false;`),
        '            for (const auto& [outputKey, outputValue] : nodeOutputs.gradients()) {',
        ...outputs.map((output, index) => `                ${index ? 'else ' : ''}if (outputKey == "${output.key}") { nodeOutput${index} = outputValue; nodeOutputReported${index} = true; }`),
        `                ${outputs.length ? 'else ' : ''}throw std::runtime_error("A computational-node provider returned an undeclared output key '" + outputKey + "'.");`,
        '                if (!std::isfinite(outputValue)) throw std::runtime_error("A computational-node provider produced a non-finite value.");',
        '            }',
        ...outputs.map((output, index) => (output.setsValue
            ? `            if (nodeOutputReported${index}) state[${output.localIndex}] = nodeOutput${index};`
            : `            if (nodeOutputReported${index}) derivative[${output.localIndex}] += nodeOutput${index};`)),
        '        }'
    ].join('\n');
}

export function emitCppProviderContribution(contribution, info) {
    if (contribution.program) {
        return [
            '        {',
            ...commentLines(contribution.symbols, '            ', '//'),
            ...cppProgramCall(contribution, info, 'stepTime', 'contributionValue', true),
            contribution.negate ? '            contributionValue = -contributionValue;' : '',
            '            if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");',
            `            derivative[${contribution.outputLocalIndex}] += contributionValue;`,
            '        }'
        ].filter(Boolean).join('\n');
    }
    const keys = Array.from(contribution.symbols.keys());
    const values = keys.map((key) => contribution.symbols.get(key).text).join(', ') || '0.0';
    const keyLiterals = keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")';
    return [
        '        {',
        ...commentLines(contribution.symbols, '            ', '//'),
        `            const double inputValues[] = { ${values} };`,
        `            const std::string_view inputKeys[] = { ${keyLiterals} };`,
        '            konjugate::sdk::v1::OutputCollector outputCollector;',
        `            ${info.instanceVariable}->evaluate({stepTime, nodeTimeStep, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, outputCollector);`,
        '            double contributionValue = outputCollector.gradient();',
        contribution.negate ? '            contributionValue = -contributionValue;' : '',
        '            if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");',
        `            derivative[${contribution.outputLocalIndex}] += contributionValue;`,
        '        }'
    ].filter(Boolean).join('\n');
}

// Every parallelism mode calls the same per-node lambda body -- only how (and which subset of)
// nodes get called differs. Correctness relies on each lambda touching disjoint globalState
// indices (confirmed: a node's commit lines only ever write its own states' global indices), so
// running them concurrently (openmp/stdThread) or on separate processes (mpi) needs no locking.
function cppNodeIntegratorLambdas(model, providerInfo) {
    return model.nodePlans.map((plan, nodeIndex) => {
        const nodeProgram = plan.nodeProvider?.program ? [emitCppNodeProgram(plan.nodeProvider, providerInfo.get(plan.nodeProvider))] : [];
        const stateCount = plan.node.states.length;
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const emitContribution = (contribution) => (contribution.implementation
            ? emitCppProviderContribution(contribution, providerInfo.get(contribution))
            : emitCppRegularContribution(contribution));
        const commitLines = plan.node.states.map((state, index) => (
            `        globalState[${model.stateRecord.get(state.id).globalIndex}] = state[${index}];`
        )).join('\n');
        const resets = cppNodeResetPieces(model, plan, nodeIndex);
        return [
            `    // Node: ${plan.node.name}`,
            `    const auto integrateNode${nodeIndex} = [&]() {`,
            `        double state[${stateCount}] = { ${seed} };`,
            // Its resets' conditions read at the step's start, without firing: an edge at the instant was the step's, before this.
            ...(resets ? resets.startLines : []),
            cppNodeSubstepLines(plan, emitContribution, { nodeLines: nodeProgram, afterSubstep: cppProgramAdvanceLines(plan, providerInfo, model), resets,
                atSubstepStart: cppInstantSubstepLines(model, plan, nodeIndex) }),
            cppAlgebraicLines(plan, providerInfo),
            commitLines,
            ...cppResetBeforeCommitLines(model, plan),
            '    };'
        ].join('\n');
    }).join('\n');
}

// Euler, node by node: a node's own blocks of algebraic states (src/constraintExport.mjs, nodeLocalBlocks) found again at the start of each of
// its substeps after the first, from the global step's snapshot with the node's states as they are, as the engine's solveNodeBlocks finds
// them (only in a node of more than one substep, and not under Verlet).
export function cppInstantSubstepLines(model, plan, nodeIndex) {
    const blocks = model.instant?.nodeLocalBlocks[nodeIndex] ?? [];
    if (!blocks.length || plan.substeps <= 1 || plan.verletKicked) return [];
    const places = plan.node.states.map((state) => model.stateRecord.get(state.id).globalIndex);
    return [
        '            if (substep > 0) {',
        '                std::vector<double> instantLocal = snapshot;',
        ...places.map((place, local) => `                instantLocal[${place}] = state[${local}];`),
        '                std::vector<double> instantLocalFinal;',
        ...blocks.map((block) => `                instantSolveBlock(${block}, konjugate::integrators::InstantSolve::stage, stepTime, instantLocal, instantLocalFinal);`),
        ...places.map((place, local) => `                state[${local}] = instantLocal[${place}];`),
        '            }'
    ];
}

function cppDispatchLines(parallelism) {
    if (parallelism === 'openmp') {
        return [
            '        #pragma omp parallel for',
            '        for (int nodeIndex = 0; nodeIndex < nodeCount; ++nodeIndex) nodeIntegrators[static_cast<std::size_t>(nodeIndex)]();'
        ];
    }
    if (parallelism === 'stdThread') {
        return [
            '        // Spawns and joins a thread per node every step -- the simplest correct approach.',
            '        // A persistent worker pool would avoid the repeated spawn cost; left as a possible',
            '        // follow-up rather than obscuring the reference logic here.',
            '        std::vector<std::thread> workers;',
            '        workers.reserve(nodeIntegrators.size());',
            '        for (const auto& integrate : nodeIntegrators) workers.emplace_back(integrate);',
            '        for (auto& worker : workers) worker.join();'
        ];
    }
    if (parallelism === 'mpi') {
        return [
            '        for (int nodeIndex = myNodeStart; nodeIndex < myNodeEnd; ++nodeIndex) nodeIntegrators[static_cast<std::size_t>(nodeIndex)]();',
            '        MPI_Allgatherv(MPI_IN_PLACE, 0, MPI_DATATYPE_NULL, globalState.data(), recvCounts.data(), displacements.data(), MPI_DOUBLE, MPI_COMM_WORLD);'
        ];
    }
    return ['        for (const auto& integrate : nodeIntegrators) integrate();'];
}

// Splits nodes into contiguous, evenly-sized-by-node-count blocks across MPI ranks, computed at
// runtime since the rank count is an `mpirun -n` choice, not known at generation time. Contiguous
// blocks mean each rank's owned states are also one contiguous global-index range (global indices
// are assigned in node order), which is what lets one MPI_Allgatherv reconcile the full state
// vector -- every rank derives the same recvCounts/displacements independently, no extra
// coordination message needed.
function mpiSetupLines(model) {
    return [
        '    int worldRank = 0;',
        '    int worldSize = 1;',
        '    MPI_Comm_rank(MPI_COMM_WORLD, &worldRank);',
        '    MPI_Comm_size(MPI_COMM_WORLD, &worldSize);',
        `    constexpr std::size_t nodeStateOffsets[] = { ${nodeStateOffsetLiterals(model)} };`,
        '    const int nodesPerRank = (nodeCount + worldSize - 1) / worldSize;',
        '    const int myNodeStart = std::min(worldRank * nodesPerRank, nodeCount);',
        '    const int myNodeEnd = std::min(myNodeStart + nodesPerRank, nodeCount);',
        '    std::vector<int> recvCounts(static_cast<std::size_t>(worldSize));',
        '    std::vector<int> displacements(static_cast<std::size_t>(worldSize));',
        '    for (int rank = 0; rank < worldSize; ++rank) {',
        '        const int rankNodeStart = std::min(rank * nodesPerRank, nodeCount);',
        '        const int rankNodeEnd = std::min(rankNodeStart + nodesPerRank, nodeCount);',
        '        displacements[static_cast<std::size_t>(rank)] = static_cast<int>(nodeStateOffsets[static_cast<std::size_t>(rankNodeStart)]);',
        '        recvCounts[static_cast<std::size_t>(rank)] = static_cast<int>(nodeStateOffsets[static_cast<std::size_t>(rankNodeEnd)] - nodeStateOffsets[static_cast<std::size_t>(rankNodeStart)]);',
        '    }'
    ].join('\n');
}

// ---- Runge–Kutta 4, the whole model at once (docs/proposals/integrators.md) ----

// The node's states a stage adds a rate to (those its Rate terms reach), as local indexes, in order.
export function integratedLocalIndexes(plan) {
    // A node's program in the current format takes part in the stages: its rate outputs are integrated too.
    const programRates = plan.nodeProvider?.program ? plan.nodeProvider.outputs.filter((output) => !output.setsValue && !output.residual).map((output) => output.localIndex) : [];
    return [...new Set([...plan.contributions.map((contribution) => contribution.outputLocalIndex), ...programRates])].sort((left, right) => left - right);
}

// Per state of the model, whether the method integrates it: 1, or 0 for a state that holds through the stages.
export function integratedFlags(model) {
    const flags = new Array(model.globalStateCount).fill(0);
    for (const plan of model.nodePlans) {
        for (const local of integratedLocalIndexes(plan)) flags[model.stateRecord.get(plan.node.states[local].id).globalIndex] = 1;
    }
    return flags;
}

// A term written as a program, at a stage: evaluated once, at the global step's start (the first stage of its first step), with the
// global step as its step, and held through the stages -- as the engine holds a program (docs/proposals/integrators.md, Programs).
function emitCppStageProviderContribution(contribution, info) {
    const keys = Array.from(contribution.symbols.keys());
    const values = keys.map((key) => contribution.symbols.get(key).text).join(', ') || '0.0';
    const keyLiterals = keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")';
    return [
        '        {',
        ...commentLines(contribution.symbols, '            ', '//'),
        '            if (stageStep == 0 && stageIndex == 0) {',
        `                const double inputValues[] = { ${values} };`,
        `                const std::string_view inputKeys[] = { ${keyLiterals} };`,
        '                konjugate::sdk::v1::OutputCollector outputCollector;',
        `                ${info.instanceVariable}->evaluate({stepTime, globalTimeStep, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, outputCollector);`,
        '                double contributionValue = outputCollector.gradient();',
        contribution.negate ? '                contributionValue = -contributionValue;' : '',
        '                if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");',
        `                heldValue[${info.index}] = contributionValue;`,
        '            }',
        `            derivative[${contribution.outputLocalIndex}] += heldValue[${info.index}];`,
        '        }'
    ].filter(Boolean).join('\n');
}

// Each node's rates at a stage, from the stage's states: its own read as `state`, the others' as `snapshot`, both the same stage values.
export function cppStageLambdas(model, providerInfo, rejection) {
    return model.nodePlans.map((plan, nodeIndex) => {
        const stateCount = plan.node.states.length;
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const contributionLines = [
            ...(plan.contributions.length ? [contributionCode(plan.contributions, (contribution) => (
                contribution.program ? emitCppStageProgramContribution(contribution, providerInfo.get(contribution), rejection)
                    : contribution.implementation ? emitCppStageProviderContribution(contribution, providerInfo.get(contribution)) : emitCppRegularContribution(contribution)
            ), 'cpp')] : []),
            // A node's own program in the current format, after every term, as the engine orders them.
            ...(plan.nodeProvider?.program ? [emitCppNodeProgram(plan.nodeProvider, providerInfo.get(plan.nodeProvider), rejection)] : [])
        ].join('\n');
        const rateLines = integratedLocalIndexes(plan).map((local) => (
            `        rates[${model.stateRecord.get(plan.node.states[local].id).globalIndex}] = derivative[${local}];`
        )).join('\n');
        return [
            `    // Node: ${plan.node.name}`,
            `    const auto stageNode${nodeIndex} = [&]() {`,
            '        [[maybe_unused]] const std::vector<double>& snapshot = *stageStates;',
            '        [[maybe_unused]] std::vector<double>& rates = *stageRates;',
            `        [[maybe_unused]] double state[${stateCount}] = { ${seed} };`,
            '        [[maybe_unused]] const double nodeTimeStep = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
            `        [[maybe_unused]] double derivative[${stateCount}] = {};`,
            contributionLines,
            rateLines,
            '    };'
        ].filter(Boolean).join('\n');
    }).join('\n');
}

// A global step's end beside algebraic states (afterGlobalStep in engine/src/simulationRunner.cpp): found and kept from the states the step
// reached, then (under a whole-model method) the Updates from them, then found again from what the Updates set (nothing moves when they set
// nothing the equations read: the solve then keeps what it found). With parts whose conditions are latched (event location), found again as
// after a jump (resolveConstraintsAfterJump, the engine's restage): a condition an Update turned read again, and each one the values found
// turn in turn, until the latches agree with the values.
export function cppInstantStepEndLines(model, providerInfo, whole, updates = null, { time = '(step + 1) * globalTimeStep', vector = 'globalState', updateTime = '(step + 1) * globalTimeStep' } = {}) {
    const relatch = whole && model.instant.blocks.some((block) => block.latched);
    return [
        // Index reduction (stage 7): the states the step reached on the derived conditions first.
        ...(model.instant.reduction ? [`        instantProject(${time}, ${vector});`] : []),
        `        instantAccept(konjugate::integrators::InstantSolve::stage, ${time}, ${vector}, true);`,
        ...(whole ? updates ?? cppWholeModelUpdateLines(model, providerInfo, updateTime) : []),
        relatch ? `        resolveConstraintsAfterJump(${time}, ${vector});` : `        instantAccept(konjugate::integrators::InstantSolve::jump, ${time}, ${vector}, true);`
    ];
}

// After the method's steps, as after the engine's: each node's values set from the states it reached, at the step's end (`time`, as
// cppAlgebraicLines takes it).
export function cppWholeModelUpdateLines(model, providerInfo, time = '(step + 1) * globalTimeStep') {
    return model.nodePlans.filter((plan) => plan.algebraic.length).map((plan) => [
        `        // Updates: ${plan.node.name}`,
        '        {',
        `            double state[${plan.node.states.length}] = { ${plan.node.states.map((state) => `globalState[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')} };`,
        '            [[maybe_unused]] const double nodeTimeStep = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
        cppAlgebraicLines(plan, providerInfo, time).split('\n').map((line) => `    ${line}`).join('\n'),
        ...plan.node.states.map((state, index) => `            globalState[${model.stateRecord.get(state.id).globalIndex}] = state[${index}];`),
        '        }'
    ].join('\n'));
}

// Every state's absolute tolerance under Adaptive, in the program's state order: its own (numerics.absoluteTolerance) or the run's.
function absoluteTolerancesOf(model, runAbsolute) {
    const tolerances = new Array(model.globalStateCount).fill(runAbsolute);
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) {
            const own = state.numerics?.absoluteTolerance;
            if (own !== undefined) tolerances[model.stateRecord.get(state.id).globalIndex] = own;
        }
    }
    return tolerances;
}

// Under Stiff, per state of the model, the states its derivative reads at a stage, as the engine works them out (stageReads in
// engine/src/wholeModelIntegration.cpp): every state an equation into it uses. A program is held through the stages (a version 1
// program is never known to be pure), so it reads none. The Jacobian's pattern is built from these.
export function stageReadsOf(model, { throughInstant = true } = {}) {
    const reads = Array.from({ length: model.globalStateCount }, () => []);
    // A program in the current format reads every state it is bound to, or those its output declares it depends on (as the engine's
    // stageReads narrows them); a program in the older format is held, and read nothing within the step.
    const programReads = (task, output) => task.stateBindings.filter((binding) => !output?.dependsOn || output.dependsOn.includes(binding.key))
        .map((binding) => model.stateRecord.get(binding.stateId).globalIndex);
    for (const plan of model.nodePlans) {
        for (const contribution of plan.contributions) {
            if (contribution.implementation && !contribution.program) continue;
            const output = model.stateRecord.get(plan.node.states[contribution.outputLocalIndex].id).globalIndex;
            if (contribution.program) {
                reads[output].push(...programReads(contribution, contribution.program.outputs[0]));
                continue;
            }
            for (const stateId of contribution.boundStateIds) reads[output].push(model.stateRecord.get(stateId).globalIndex);
        }
        const task = plan.nodeProvider?.program ? plan.nodeProvider : null;
        for (const output of task?.outputs ?? []) {
            if (output.setsValue) continue;
            reads[output.globalIndex].push(...programReads(task, task.program.outputs.find((port) => port.key === output.key)));
        }
    }
    // Algebraic states are no states of the method's: each reads every state its block's rows read outside it, through the blocks before it,
    // and a state reading one reads those instead (stageReads in engine/src/wholeModelIntegration.cpp).
    if (model.instant && throughInstant) {
        const instant = new Set(model.instant.unknowns);
        const through = new Map();
        for (const block of model.instant.blocks) {
            const found = [];
            for (const term of block.allTerms) {
                if (term.state === null) continue;
                if (!instant.has(term.state)) found.push(term.state);
                else found.push(...(through.get(term.state) ?? []));
            }
            const sorted = [...new Set(found)].sort((left, right) => left - right);
            for (const state of block.unknowns) through.set(state, sorted);
        }
        for (let state = 0; state < reads.length; ++state) {
            if (instant.has(state)) continue;
            reads[state] = reads[state].flatMap((read) => (instant.has(read) ? through.get(read) ?? [] : [read]));
        }
        for (const state of instant) reads[state] = through.get(state) ?? [];
    }
    return reads.map((list) => [...new Set(list)].sort((left, right) => left - right));
}

// The mass-matrix form under Stiff and BDF (docs/proposals/algebraicConstraints.md, stage 8; massMatrixReads in
// engine/src/wholeModelIntegration.cpp): the algebraic states are states of the method's, each reading what its row (the residual matched to
// it) reads; every other state what its equations read, algebraic states among them.
export function massMatrixReadsOf(model) {
    const reads = stageReadsOf(model, { throughInstant: false });
    for (const block of model.instant.blocks) {
        const rowReads = block.rows.map(() => []);
        for (const term of block.allTerms) if (term.state !== null) rowReads[term.row].push(term.state);
        // A program's part: every state it binds, onto its row; a node program's output, every state the program binds, onto each row.
        const indexOf = (stateId) => model.stateRecord.get(stateId)?.globalIndex;
        block.rowParts.forEach((parts, row) => {
            for (const part of parts) {
                if (!part.implementation) continue;
                if (part.nodeOutput === undefined) {
                    for (const stateId of part.boundStateIds) if (indexOf(stateId) !== undefined) rowReads[row].push(indexOf(stateId));
                    continue;
                }
                const bound = (part.implementation.bindings ?? []).filter((binding) => binding.kind !== 'parameter' && binding.kind !== 'time')
                    .map((binding) => indexOf(binding.stateId)).filter((index) => index !== undefined);
                for (const into of rowReads) into.push(...bound);
            }
        });
        block.unknowns.forEach((state, row) => { reads[state] = [...new Set(rowReads[row])].sort((left, right) => left - right); });
    }
    return reads;
}

// The entries of a stiff method's stage matrix with this pattern (stagePatternEntries in engine/src/simulationRunner.cpp): each integrated
// state's row, the integrated states it reads, and its diagonal.
function stagePatternEntries(reads, integrated) {
    let entries = 0;
    integrated.forEach((flag, state) => {
        if (!flag) return;
        let diagonal = false;
        for (const read of reads[state] ?? []) {
            if (!integrated[read]) continue;
            entries += 1;
            if (read === state) diagonal = true;
        }
        if (!diagonal) entries += 1;
    });
    return entries;
}

// The mass-matrix form, where the engine takes it (constraintFormAsked and the rule after it in engine/src/simulationRunner.cpp): asked for by
// `constraints.form`, or automatically where its stage matrix has fewer entries than the state-space form's. Null for the state-space form;
// else { integrated (the algebraic states too), algebraic (per state), errorGroups (the nodes' and then the algebraic states'), reads }.
export function massMatrixFormOf(model, runConfiguration, method) {
    // A form the engine does not know is refused under a whole-model method, as the engine refuses it there (constraintFormAsked), not
    // taken as automatic.
    const given = runConfiguration?.constraints?.form;
    if (given !== undefined && method !== 'nodeByNode' && !['automatic', 'stateSpace', 'massMatrix'].includes(given)) {
        throw new LocalizedError('codeExport.unknownConstraintForm', { form: String(given) });
    }
    if (!model.instant || !(isRosenbrock(method) || method === 'bdf')) return null;
    const asked = runConfiguration?.constraints?.form ?? 'automatic';
    if (asked === 'stateSpace') return null;
    const integrated = integratedFlags(model);
    const algebraic = new Array(model.globalStateCount).fill(0);
    for (const state of model.instant.unknowns) {
        integrated[state] = 1;
        algebraic[state] = 1;
    }
    const reads = massMatrixReadsOf(model);
    if (asked !== 'massMatrix' && !(stagePatternEntries(reads, integrated) < stagePatternEntries(stageReadsOf(model), integratedFlags(model)))) return null;
    return { integrated, algebraic, reads, errorGroups: [...errorGroupsOf(model), [...model.instant.unknowns]] };
}

// The stiff methods' exact Jacobian (docs/proposals/integrators.md, Jacobians for Rodas4 and BDF), as compileJacobianPlan in
// engine/src/jacobianAssembly.cpp works it out: every equation into an integrated state differentiated (src/expressionDerivative.mjs)
// with respect to each state it binds and the time, node by node, each node's terms in order, each term's bindings in order, each
// derivative added into its entry of the Jacobian (laid out as makeStiffSystem lays it out) or of df/dt. A program in the older format is
// held through the stages, so it reads no column; one in the current format is evaluated at every stage, so each column it reads (narrowed
// to its declared dependencies) is left to finite differences, and df/dt with it, as the engine leaves them. df/dt is exact unless a
// parameter that follows a stored schedule is differentiated through. Null when the run asks for finite differences.
// The Jacobian's layout as makeStiffSystem lays it out (stiffSystem.hpp): the integrated states' places (`position`, -1 for a state held
// through the stages), each integrated state's row of columns (itself and the integrated states it reads), sorted, and where each row
// starts in the entries.
export function jacobianLayoutOf(model, stageReads, integrated = integratedFlags(model)) {
    const position = [];
    let count = 0;
    integrated.forEach((flag, index) => { position[index] = flag ? count++ : -1; });
    const rows = [];
    integrated.forEach((flag, index) => {
        if (!flag) return;
        const columns = new Set([position[index]]);
        for (const read of stageReads[index] ?? []) if (position[read] >= 0) columns.add(position[read]);
        rows.push([...columns].sort((left, right) => left - right));
    });
    const rowStart = [0];
    rows.forEach((columns) => rowStart.push(rowStart.at(-1) + columns.length));
    return { integrated, position, count, rows, rowStart };
}

export function exactJacobianOf(model, stageReads, jacobianMethod, massMatrix = null) {
    if (jacobianMethod === 'finiteDifference') return null;
    const { position, count, rows, rowStart } = jacobianLayoutOf(model, stageReads, massMatrix?.integrated);
    const exactColumn = new Array(count).fill(1);
    let opaque = false;
    const programReads = (task, output) => {
        for (const binding of task.stateBindings) {
            if (output?.dependsOn && !output.dependsOn.includes(binding.key)) continue;
            const column = position[model.stateRecord.get(binding.stateId).globalIndex];
            if (column >= 0) exactColumn[column] = 0;
        }
    };
    for (const plan of model.nodePlans) {
        for (const contribution of plan.contributions) {
            if (!contribution.program) continue;
            opaque = true;
            programReads(contribution, contribution.program.outputs[0]);
        }
        if (plan.nodeProvider?.program) {
            opaque = true;
            for (const output of plan.nodeProvider.outputs) {
                if (!output.setsValue) programReads(plan.nodeProvider, plan.nodeProvider.program.outputs.find((port) => port.key === output.key));
            }
        }
    }
    const entryOf = (row, column) => {
        const found = rows[row].indexOf(column);
        if (found < 0) throw new Error('A derivative falls outside the Jacobian\'s pattern.'); // i18n-ignore: an internal check: a bug if a person ever meets it
        return rowStart[row] + found;
    };
    // Algebraic states (src/constraintExport.mjs): each a chain whose columns are what its block's rows read outside it (through the chains of
    // the blocks before it), its derivatives by them found by the implicit function theorem at each Jacobian (compileJacobianPlan's
    // StageValueBlockSolve); exact when every part of the block is an equation and every chain it reads is exact.
    const chains = [];
    const chainOfState = new Map();
    const blockSolves = [];
    let implicitTimeInexact = false;
    // The mass-matrix form: the algebraic states are positions of their own, each block's rows its residuals' derivatives, exact when every
    // part is an equation reading only positions (a block that is not leaves every column its rows read to finite differences).
    const algebraicRows = [];
    if (model.instant && massMatrix) {
        model.instant.blocks.forEach((block) => {
            const exact = !block.programPart && block.allTerms.every((term) => term.state === null || position[term.state] >= 0);
            if (!block.exactTime || !exact) implicitTimeInexact = true;
            if (exact) {
                algebraicRows.push(block);
                return;
            }
            for (const state of block.unknowns) for (const column of rows[position[state]] ?? []) exactColumn[column] = 0;
        });
    }
    if (model.instant && !massMatrix) {
        model.instant.blocks.forEach((block, blockIndex) => {
            const members = new Set(block.unknowns);
            const columns = [];
            let exact = !block.programPart;
            for (const term of block.allTerms) {
                if (term.state === null || members.has(term.state)) continue;
                if (position[term.state] >= 0) {
                    columns.push(position[term.state]);
                } else if (chainOfState.has(term.state)) {
                    const read = chains[chainOfState.get(term.state)];
                    columns.push(...read.columns);
                    exact = exact && read.exact;
                }
            }
            const sorted = [...new Set(columns)].sort((left, right) => left - right);
            const firstChain = chains.length;
            for (const state of block.unknowns) {
                chainOfState.set(state, chains.length);
                chains.push({ state, columns: sorted, exact });
            }
            if (!exact || !block.exactTime) implicitTimeInexact = true;
            if (exact) blockSolves.push({ block: blockIndex, firstChain, size: block.unknowns.length, columns: sorted });
        });
        // A term reading an algebraic state whose chain is not exact leaves the chain's columns to finite differences.
        for (const plan of model.nodePlans) {
            for (const contribution of plan.contributions) {
                if (contribution.implementation) continue;
                for (const symbol of contribution.symbols.values()) {
                    const chain = symbol.globalIndex === undefined || symbol.parameter ? undefined : chainOfState.get(symbol.globalIndex);
                    if (chain !== undefined && !chains[chain].exact) for (const column of chains[chain].columns) exactColumn[column] = 0;
                }
            }
        }
    }
    // No column the equations alone reach: finite differences throughout, as the engine then takes them (it sets up no exact columns).
    if (!exactColumn.some(Boolean)) return null;
    let scheduled = false;
    const nodes = model.nodePlans.map((plan) => {
        const terms = [];
        const timeTerms = [];
        for (const contribution of plan.contributions) {
            if (contribution.implementation) continue;
            const row = position[model.stateRecord.get(plan.node.states[contribution.outputLocalIndex].id).globalIndex];
            if (!(row >= 0)) continue;
            if (contribution.patternLoop) {
                // An array's term (src/arrayLoops.mjs): each of the node's members' derivatives, in the pattern's order, each binding's in
                // order, into the entry its state gives, as the expanded export adds its members' terms.
                const loop = contribution.patternLoop;
                const compiledLoop = compileExpressionNode(loop.mathJson);
                const entries = patternEntries(loop.arrayPlan, loop.nodePos, loop);
                const derivatives = [];
                for (const [key, symbol] of loop.symbols) {
                    if (symbol.parameter) {
                        if (symbol.schedule !== undefined && differentiateNode(compiledLoop, key)) scheduled = true;
                        continue;
                    }
                    const time = symbol.time !== undefined;
                    if (!time && symbol.kind !== 'nodeState' && symbol.globalIndex === undefined) continue;
                    const derivative = differentiateNode(compiledLoop, key);
                    if (derivative) derivatives.push({ key, symbol, time, expression: derivative });
                }
                const stateDerivatives = derivatives.filter((entry) => !entry.time);
                const columnOf = (symbol, entry, ownIsTarget) => {
                    if (symbol.kind !== 'nodeState') return position[symbol.globalIndex];
                    const own = symbol.end === (ownIsTarget ? 'target' : 'source');
                    const global = loop.arrayPlan.stateTables[symbol.tableIndex][own ? loop.nodePos : entry[0]];
                    return global >= 0 ? position[global] : -1;
                };
                const targets = entries.flatMap((entry) => stateDerivatives.map(({ symbol }) => {
                    const column = columnOf(symbol, entry, entry[3] === 1);
                    return column >= 0 && exactColumn[column] ? entryOf(row, column) : -1;
                }));
                const pattern = { contribution, loop, entries, row };
                if (stateDerivatives.length && targets.some((target) => target >= 0)) terms.push({ pattern: { ...pattern, derivatives: stateDerivatives, targets } });
                const timeDerivatives = derivatives.filter((entry) => entry.time);
                if (timeDerivatives.length) timeTerms.push({ pattern: { ...pattern, derivatives: timeDerivatives, targets: entries.flatMap(() => timeDerivatives.map(() => row)) } });
                continue;
            }
            const compiled = compileExpressionNode(contribution.mathJson);
            for (const [key, symbol] of contribution.symbols) {
                if (symbol.parameter) {
                    if (symbol.schedule !== undefined && differentiateNode(compiled, key)) scheduled = true;
                    continue;
                }
                const time = symbol.time !== undefined;
                // Through an algebraic state's exact chain: one entry per column of the chain (none where the column is not exact).
                const chain = !time && symbol.globalIndex !== undefined && !(position[symbol.globalIndex] >= 0) ? chainOfState.get(symbol.globalIndex) : undefined;
                if (chain !== undefined) {
                    if (!chains[chain].exact) continue;
                    const derivative = differentiateNode(compiled, key);
                    if (!derivative) continue;
                    const targets = chains[chain].columns.map((column) => (exactColumn[column] ? entryOf(row, column) : -1));
                    if (!targets.some((target) => target >= 0)) continue;
                    terms.push({ contribution, expression: derivative, negate: contribution.negate, chain, targets, row });
                    continue;
                }
                if (!time && !(position[symbol.globalIndex] >= 0 && exactColumn[position[symbol.globalIndex]])) continue;
                const derivative = differentiateNode(compiled, key);
                if (!derivative) continue;
                (time ? timeTerms : terms).push({ contribution, expression: derivative, negate: contribution.negate,
                    target: time ? row : entryOf(row, position[symbol.globalIndex]) });
            }
        }
        return { plan, terms, timeTerms };
    });
    // The mass-matrix form's algebraic rows: each derivative of an exact block's rows into its entry (its row the position of the state the row
    // is matched to, its column the state's), or into df/dt for the time; none where the column is not exact.
    const rowsOfBlocks = algebraicRows.map((block) => block.allTerms.map((term) => {
        const row = position[block.unknowns[term.row]];
        if (term.state === null) return { term, target: -1, timeRow: row };
        const column = position[term.state];
        return { term, target: exactColumn[column] ? entryOf(row, column) : -1, timeRow: -1 };
    }));
    return { nodes, exactTime: !opaque && !scheduled && !implicitTimeInexact, exactColumn, chains, chainOfState, blockSolves, position, algebraicRows: rowsOfBlocks, massMatrix: Boolean(massMatrix) };
}

// An array's term in the exact Jacobian (exactJacobianOf): a loop over the node's members, in the pattern's order, from a table of [the other
// end's place, the member's index, its index among the active members, 1 when the node is the target], each binding's derivative a statement
// of its own added into the entry the table of targets gives (none where its column is not exact), as the expanded export adds them.
let patternJacobianCount = 0;
function patternJacobianLines({ loop, entries, derivatives, targets }, language, into, indent) {
    const py = language === 'python';
    const id = patternJacobianCount++;
    const entryName = py ? `jacobian_members_${id}` : `jacobianMembers${id}`;
    const targetName = py ? `jacobian_targets_${id}` : `jacobianTargets${id}`;
    const k = py ? 'array_member' : 'arrayMember';
    const none = targets.length ? Math.max(...targets) + 1 : 0;
    const table = (name, values) => {
        const rows = [];
        for (let at = 0; at < values.length; at += 32) rows.push(values.slice(at, at + 32).join(', ')); // i18n-ignore: values in the generated code
        return py ? [`${indent}${name} = (`, ...rows.map((row) => `${indent}    ${row},`), `${indent})`]
            : [`${indent}static const std::size_t ${name}[${values.length}] = {`, ...rows.map((row, at) => `${indent}    ${row}${at < rows.length - 1 ? ',' : ''}`), `${indent}};`];
    };
    const field = (index) => `${entryName}[4 * ${k} + ${index}]`;
    const statements = (ownEnd, inner) => {
        const otherEnd = ownEnd === 'target' ? 'source' : 'target';
        const texts = patternSymbolTexts(loop.symbols, language, {
            arrayIndex: loop.arrayIndex, vector: 'snapshot', endVars: { [ownEnd]: String(loop.nodePos), [otherEnd]: field(0) }, memberVar: field(1), activeVar: field(2),
            ownNode: { end: ownEnd, nodePos: loop.nodePos }, time: 'start', doubleLiteral
        });
        const sign = ownEnd === loop.outputRole ? '' : '-';
        return derivatives.flatMap(({ expression }, position) => {
            const target = `${targetName}[${derivatives.length} * ${k} + ${position}]`;
            const value = emitExpression(expression, texts, py ? pythonOperators : cppOperators);
            return py ? [`${inner}if ${target} != ${none}:`, `${inner}    value = ${value}`, `${inner}    ${into}[${target}] += ${sign}value`]
                : [`${inner}if (${target} != ${none}) {`, `${inner}    const double value = ${value};`, `${inner}    ${into}[${target}] += ${sign}value;`, `${inner}}`];
        });
    };
    const roles = new Set(entries.map((entry) => entry[3]));
    const lines = [...table(entryName, entries.flat()), ...table(targetName, targets.map((target) => (target < 0 ? none : target)))];
    if (py) {
        lines.push(`${indent}for ${k} in range(${entries.length}):`); // i18n-ignore: written into the exported code
        if (roles.size === 1) lines.push(...statements([...roles][0] ? 'target' : 'source', `${indent}    `));
        else lines.push(`${indent}    if ${field(3)}:`, ...statements('target', `${indent}        `), `${indent}    else:`, ...statements('source', `${indent}        `)); // i18n-ignore: written into the exported code
    } else {
        lines.push(`${indent}for (std::size_t ${k} = 0; ${k} < ${entries.length}; ++${k}) {`);
        if (roles.size === 1) lines.push(...statements([...roles][0] ? 'target' : 'source', `${indent}    `));
        else lines.push(`${indent}    if (${field(3)}) {`, ...statements('target', `${indent}        `), `${indent}    } else {`, ...statements('source', `${indent}        `), `${indent}    }`);
        lines.push(`${indent}}`);
    }
    return lines;
}

// The exact Jacobian in C++: a lambda per node adding its terms' derivatives, read from the node's states as its stage reads them, and
// the system told to take its columns from them (stiffSystem.hpp's exact). Each derivative is a statement of its own, then added, as the
// engine adds it, so no compiler fuses the two.
function cppExactJacobianLines(model, exactJacobian) {
    if (!exactJacobian) return [];
    const { lambdas, calls } = cppExactJacobianTerms(model, exactJacobian);
    const chained = exactJacobian.chains?.length > 0;
    return [
        '    // The Jacobian exactly, from every equation\'s derivatives, as the engine works it out (docs/proposals/integrators.md, Jacobians',
        '    // for Rodas4 and BDF): no column is left to finite differences.',
        '    std::vector<double>* jacobianEntries = nullptr;',
        '    std::vector<double>* jacobianTime = nullptr;',
        // Algebraic states: each one's derivatives by the columns its chain reads, and by the time (src/constraintExport.mjs).
        ...(chained ? [
            `    std::vector<std::vector<double>> jacobianChains = { ${exactJacobian.chains.map((chain) => `std::vector<double>(${chain.exact ? chain.columns.length : 0}, 0.0)`).join(', ')} };`,
            '    std::vector<double> jacobianChainTime;'
        ] : []),
        ...(model.instant && !exactJacobian.massMatrix ? ['    std::vector<double> instantJacobian;'] : []),
        ...lambdas,
        exactJacobian.exactColumn.every(Boolean)
            ? '    konjugate::integrators::useExactColumns(system, std::vector<unsigned char>(system.integratedStates.size(), 1));'
            // A program in the current format reads these columns: they are left to finite differences.
            : `    konjugate::integrators::useExactColumns(system, std::vector<unsigned char>{ ${exactJacobian.exactColumn.join(', ')} });`,
        `    system.exactTime = ${exactJacobian.exactTime};`,
        '    system.exact = [&](double time, const std::vector<double>& states, std::vector<double>& jacobian, std::vector<double>* dT) {',
        '        stepTime = time;',
        // At the Jacobian's point the algebraic states found from its states (withStageValues); in the mass-matrix form read as given.
        ...(model.instant && !exactJacobian.massMatrix ? ['        instantJacobian = states;', '        instantSolveAll(konjugate::integrators::InstantSolve::stage, time, instantJacobian);', '        stageStates = &instantJacobian;']
            : ['        stageStates = &states;']),
        '        jacobianEntries = &jacobian;',
        '        jacobianTime = dT;',
        '        std::fill(jacobian.begin(), jacobian.end(), 0.0);',
        '        if (dT) std::fill(dT->begin(), dT->end(), 0.0);',
        ...(chained ? [
            '        for (auto& chain : jacobianChains) std::fill(chain.begin(), chain.end(), 0.0);',
            '        jacobianChainTime.clear();',
            '        {',
            '            [[maybe_unused]] const std::vector<double>& values = *stageStates;',
            ...cppChainSolveLines(model, exactJacobian, { emit: (node, texts) => emitExpression(node, texts, cppOperators), indent: '            ' }),
            '        }'
        ] : []),
        ...calls,
        // The mass-matrix form: the algebraic states' rows, their residuals' derivatives, at the time the residuals are read at (residualTime:
        // a schedule's corner within a rounding of a global step's end read on the step's side of it), as the engine's evaluateExactJacobian.
        ...(exactJacobian.algebraicRows?.length ? [
            '        {',
            '            [[maybe_unused]] const std::vector<double>& values = *stageStates;',
            '            [[maybe_unused]] const double rowTime = residualTime(time);',
            ...exactJacobian.algebraicRows.flat().filter(({ target, timeRow }) => target >= 0 || timeRow >= 0).map(({ term, target, timeRow }) => {
                const expression = emitExpression(term.expression, instantSymbolTexts(term.symbols, 'cpp', 'values', 'rowTime'), cppOperators);
                const value = term.negate ? `-(${expression})` : expression;
                return target >= 0 ? `            { const double value = ${value}; jacobian[${target}] += value; }`
                    : `            if (dT) { const double value = ${value}; (*dT)[${timeRow}] += value; }`;
            }),
            '        }'
        ] : []),
        '    };'
    ];
}

// Each node's terms of the exact Jacobian as a lambda adding them into `*jacobianEntries` (and df/dt into `*jacobianTime` when given), and
// the calls of those lambdas, in node order: what cppExactJacobianLines writes, and a Model Exchange FMU's directional derivatives read
// (src/fmiModelExchangeCodeGen.mjs).
export function cppExactJacobianTerms(model, exactJacobian) {
    patternJacobianCount = 0;
    const lambdas = [];
    const calls = [];
    exactJacobian.nodes.forEach(({ plan, terms, timeTerms }, nodeIndex) => {
        if (!terms.length && !timeTerms.length) return;
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const termLines = (list, into, indent) => list.flatMap((term) => (term.pattern ? patternJacobianLines(term.pattern, 'cpp', into, indent) : term.chain !== undefined ? [
            // Through an algebraic state: the derivative times its chain's, into each exact column's entry, and df/dt gains f_z dz/dt.
            `${indent}{`,
            `${indent}    const double value = ${term.negate ? `-(${emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'cpp'), cppOperators)})` : emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'cpp'), cppOperators)};`,
            ...term.targets.map((target, k) => (target >= 0 ? `${indent}    ${into}[${target}] += value * jacobianChains[${term.chain}][${k}];` : null)).filter(Boolean),
            `${indent}    if (jacobianTime && !jacobianChainTime.empty() && jacobianChainTime[${term.chain}] != 0.0) (*jacobianTime)[${term.row}] += value * jacobianChainTime[${term.chain}];`,
            `${indent}}`
        ] : [
            `${indent}{`,
            `${indent}    const double value = ${emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'cpp'), cppOperators)};`,
            `${indent}    ${into}[${term.target}] += ${term.negate ? '-value' : 'value'};`,
            `${indent}}`
        ]));
        lambdas.push([
            `    // Node: ${plan.node.name}`,
            `    const auto jacobianNode${nodeIndex} = [&]() {`,
            '        [[maybe_unused]] const std::vector<double>& snapshot = *stageStates;',
            `        [[maybe_unused]] double state[${plan.node.states.length}] = { ${seed} };`,
            '        [[maybe_unused]] const double nodeTimeStep = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
            ...termLines(terms, '(*jacobianEntries)', '        '),
            ...(timeTerms.length ? ['        if (jacobianTime) {', ...termLines(timeTerms, '(*jacobianTime)', '            '), '        }'] : []),
            '    };'
        ].join('\n'));
        calls.push(`        jacobianNode${nodeIndex}();`);
    });
    return { lambdas, calls };
}

// The same in Python: one function adding every node's terms.
function pythonExactJacobianLines(model, exactJacobian) {
    if (!exactJacobian) return [];
    patternJacobianCount = 0;
    const body = [];
    // A term through an algebraic state: the derivative times its chain's, into each exact column's entry, and df/dt gains f_z dz/dt.
    const chainLines = (term, into, indent) => {
        const expression = emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'python'), pythonOperators);
        return [
            `${indent}value = ${term.negate ? `-(${expression})` : expression}`,
            ...term.targets.map((target, k) => (target >= 0 ? `${indent}${into}[${target}] += value * jacobian_chains[${term.chain}][${k}]` : null)).filter(Boolean),
            `${indent}if d_t is not None and jacobian_chain_time and jacobian_chain_time[${term.chain}] != 0.0:`,
            `${indent}    d_t[${term.row}] += value * jacobian_chain_time[${term.chain}]`
        ];
    };
    exactJacobian.nodes.forEach(({ plan, terms, timeTerms }) => {
        if (!terms.length && !timeTerms.length) return;
        body.push(`        # Node: ${plan.node.name}`, `        state = [${plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')}]`);
        for (const term of terms) {
            if (term.pattern) {
                body.push(...patternJacobianLines(term.pattern, 'python', 'jacobian', '        '));
                continue;
            }
            if (term.chain !== undefined) {
                body.push(...chainLines(term, 'jacobian', '        '));
                continue;
            }
            body.push(`        value = ${emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'python'), pythonOperators)}`,
                `        jacobian[${term.target}] += ${term.negate ? '-value' : 'value'}`);
        }
        if (timeTerms.length) {
            body.push('        if d_t is not None:');
            for (const term of timeTerms) {
                if (term.pattern) {
                    body.push(...patternJacobianLines(term.pattern, 'python', 'd_t', '            '));
                    continue;
                }
                if (term.chain !== undefined) {
                    body.push(...chainLines(term, 'd_t', '            '));
                    continue;
                }
                body.push(`            value = ${emitExpression(term.expression, symbolTexts(term.contribution.symbols, 'python'), pythonOperators)}`,
                    `            d_t[${term.target}] += ${term.negate ? '-value' : 'value'}`);
            }
        }
    });
    const chained = exactJacobian.chains?.length > 0;
    return [
        "    # The Jacobian exactly, from every equation's derivatives, as the engine works it out: no column is left to finite differences.",
        ...(chained ? [
            `    jacobian_chains = [${exactJacobian.chains.map((chain) => `[0.0] * ${chain.exact ? chain.columns.length : 0}`).join(', ')}]`,
            '    jacobian_chain_time = []',
            ''
        ] : []),
        '    def exact_jacobian(step_time, snapshot, jacobian, d_t):',
        '        node_time_step = global_time_step / steps_per_global_step',
        // At the Jacobian's point the algebraic states found from its states (withStageValues); in the mass-matrix form read as given.
        ...(model.instant && !exactJacobian.massMatrix ? ['        snapshot = list(snapshot)', '        instant_solve_all(INSTANT_STAGE, step_time, snapshot)'] : []),
        '        for index in range(len(jacobian)):',
        '            jacobian[index] = 0.0',
        '        if d_t is not None:',
        '            for index in range(len(d_t)):',
        '                d_t[index] = 0.0',
        ...(chained ? [
            '        for chain in jacobian_chains:',
            '            for index in range(len(chain)):',
            '                chain[index] = 0.0',
            '        del jacobian_chain_time[:]',
            '        values = snapshot',
            ...pythonChainSolveLines(model, exactJacobian, { emit: (node, texts) => emitExpression(node, texts, pythonOperators), indent: '        ' })
        ] : []),
        ...body,
        // The mass-matrix form: the algebraic states' rows, their residuals' derivatives, at the time the residuals are read at (residual_time).
        ...(exactJacobian.algebraicRows?.length ? [
            '        values = snapshot',
            '        row_time = residual_time(step_time)',
            ...exactJacobian.algebraicRows.flat().filter(({ target, timeRow }) => target >= 0 || timeRow >= 0).flatMap(({ term, target, timeRow }) => {
                const expression = emitExpression(term.expression, instantSymbolTexts(term.symbols, 'python', 'values', 'row_time'), pythonOperators);
                const value = term.negate ? `-(${expression})` : expression;
                return target >= 0 ? [`        jacobian[${target}] += ${value}`]
                    : ['        if d_t is not None:', `            d_t[${timeRow}] += ${value}`];
            })
        ] : []),
        '',
        exactJacobian.exactColumn.every(Boolean)
            ? '    use_exact_columns(system, [1] * len(system.integrated_states))'
            : `    use_exact_columns(system, [${exactJacobian.exactColumn.join(', ')}])`,
        `    system.exact_time = ${exactJacobian.exactTime ? 'True' : 'False'}`,
        '    system.exact = exact_jacobian'
    ];
}

// Whether an equation evaluated at stages uses the time, or a parameter that follows a stored schedule: then Stiff works out df/dt.
function stagesReadTime(model) {
    // An algebraic state's part reading the time (or a scheduled parameter) moves it within a step.
    if (model.instant?.blocks.some((block) => !block.exactTime || block.timeTerms.length)) return true;
    // A program in the current format is given the time at every stage, so df/dt is worked out, as the engine works it out.
    if (model.nodePlans.some((plan) => plan.nodeProvider?.program || plan.contributions.some((contribution) => contribution.program))) return true;
    return model.nodePlans.some((plan) => plan.contributions.some((contribution) => {
        if (contribution.implementation) return false;
        const used = mathJsonSymbols(contribution.mathJson);
        return [...contribution.symbols].some(([key, symbol]) => used.has(key) && (symbol.time !== undefined || symbol.schedule !== undefined));
    }));
}

// The integrated states node by node, each node's in its order: the order the engine sums Adaptive's error norm in.
function errorGroupsOf(model) {
    return model.nodePlans.map((plan) => integratedLocalIndexes(plan).map((local) => model.stateRecord.get(plan.node.states[local].id).globalIndex));
}

// Every stage dispatched to the nodes as a step is under Euler, in each parallelism mode; under MPI each rank works out its own nodes'
// rates and the ranks gather them, so every rank combines the same stages.
function cppStageDispatchLines(parallelism) {
    if (parallelism === 'mpi') {
        return [
            '        for (int nodeIndex = myNodeStart; nodeIndex < myNodeEnd; ++nodeIndex) nodeIntegrators[static_cast<std::size_t>(nodeIndex)]();',
            '        MPI_Allgatherv(MPI_IN_PLACE, 0, MPI_DATATYPE_NULL, rates.data(), recvCounts.data(), displacements.data(), MPI_DOUBLE, MPI_COMM_WORLD);'
        ];
    }
    return cppDispatchLines(parallelism);
}

// The switching functions, node by node, each g = left - right from its term's symbols at (time, states), and the conditions' latches
// with the events located (events.hpp's Switching), for the stage terms to read.
// A switching function of an algebraic state's part (or of a reduced equation) reads the time as its part does, at the algebraic instant: in
// the switching functions that is the instant they are evaluated at.
function readsAlgebraicTime(functions) {
    return functions.some((fn) => [...(fn.symbols?.values?.() ?? [])].some((info) => info?.time === 'algebraic' || info?.scheduleTime === 'algebraic'));
}

export function cppSwitchingLines(model, functions, { member = false } = {}) {
    const fnTotal = switchingCount(functions);
    if (!fnTotal) return [];
    const instant = Boolean(model.instant);
    const byNode = new Map();
    functions.forEach((fn, index) => {
        if (!byNode.has(fn.nodeIndex)) byNode.set(fn.nodeIndex, []);
        byNode.get(fn.nodeIndex).push([fn, index]);
    });
    const blocks = [...byNode].map(([nodeIndex, entries]) => {
        const plan = model.nodePlans[nodeIndex];
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        return [
            `        {   // Node: ${plan.node.name}`,
            `            [[maybe_unused]] double state[${plan.node.states.length}] = { ${seed} };`,
            ...loopedLines(entries.map(([fn, index]) => {
                const texts = symbolTexts(fn.symbols, 'cpp');
                return { key: fn.arrayId, lines: [`            values[${index}] = ${emitExpression(compileExpressionNode(fn.left), texts, cppOperators)} - ${emitExpression(compileExpressionNode(fn.right), texts, cppOperators)};`] };
            }), 'cpp'),
            '        }'
        ].join('\n');
    });
    const patGroups = functions.patternGroups ?? [];
    const patBlocks = patGroups.flatMap((g) => {
        const arr = model.patternArrays[g.arrayIndex];
        if (g.kind === 'sharedNode') {
            const texts = patternSymbolTexts(g.symbols, 'cpp', {
                arrayIndex: g.arrayIndex, vector: 'snapshot', endVars: { node: 'u' }, memberVar: '0',
                time: g.isReset ? 'reset' : 'start', doubleLiteral
            });
            const diff = `${emitExpression(compileExpressionNode(g.left), texts, cppOperators)} - ${emitExpression(compileExpressionNode(g.right), texts, cppOperators)}`;
            return [
                `        for (std::size_t u = 0; u < ${arr.nodes.length}; ++u) {`,
                ...(g.count < arr.nodes.length
                    ? [`            const std::size_t fn = arr${g.arrayIndex}_fn_${g.groupIndex}[u]; if (fn < ${fnTotal}) values[fn] = ${diff};`]
                    : [`            values[arr${g.arrayIndex}_fn_${g.groupIndex}[u]] = ${diff};`]),
                '        }'
            ];
        }
        const texts = patternSymbolTexts(g.symbols, 'cpp', {
            arrayIndex: g.arrayIndex, vector: 'snapshot', time: g.isReset ? 'reset' : 'start', doubleLiteral
        });
        const diff = `${emitExpression(compileExpressionNode(g.left), texts, cppOperators)} - ${emitExpression(compileExpressionNode(g.right), texts, cppOperators)}`;
        return [
            `        for (std::size_t m = 0; m < arr${g.arrayIndex}_pairs.size(); ++m) {`,
            `            const auto& pair = arr${g.arrayIndex}_pairs[m];`,
            `            values[${g.baseFn} + m] = ${diff};`,
            '        }'
        ];
    });
    const comparisonsExpr = patGroups.length ? [
        '    static const std::vector<unsigned char> switchingComparisons = [&] {',
        `        std::vector<unsigned char> out = { ${functions.map((fn) => fn.comparison).join(', ')} };`,
        ...patGroups.map((g) => `        out.insert(out.end(), ${g.count}, static_cast<unsigned char>(${g.comparison}));`),
        '        return out;',
        '    }();',
        '    konjugate::integrators::Switching<std::function<void(double, const std::vector<double>&, std::vector<double>&)>> switching(evaluateSwitching, switchingComparisons);'
    ] : [
        `    konjugate::integrators::Switching<std::function<void(double, const std::vector<double>&, std::vector<double>&)>> switching(evaluateSwitching, { ${functions.map((fn) => fn.comparison).join(', ')} });`
    ];
    return [
        '    // Event location (docs/proposals/integrators.md): each comparison of a condition in a Rate equation, g = a - b, watched; the',
        '    // terms read the condition latched through each step, and a step that crosses a switch is retaken to end on it.',
        ...(instant ? cppInstantSwitchingLines(member) : []),
        `    const auto evaluateSwitching = [&](double time, const std::vector<double>& ${instant ? 'given' : 'snapshot'}, std::vector<double>& values) {`,
        '        [[maybe_unused]] const double stepTime = time;',
        ...(hasWholeResets(functions) ? ['        [[maybe_unused]] const double resetTime = time;'] : []),
        ...(readsAlgebraicTime(functions) ? ['        [[maybe_unused]] const double algebraicTime = time;'] : []),
        ...(instant ? ['        const std::vector<double>& snapshot = switchingValues(given, time);'] : []),
        ...blocks,
        ...patBlocks,
        '    };',
        ...comparisonsExpr,
        ...(instant && model.instant.blocks.some((block) => block.latched) ? ['    instantLatched = &switching.latches;'] : [])
    ];
}

// Beside algebraic states, what the switching conditions read (switchingValues in engine/src/simulationRunner.cpp): the states with the
// algebraic states found at the point, from the point kept last, in a copy of their own; or the states as given while
// `switchingReadsAsGiven` (just after a jump's solve, at the run's first reading), solving nothing.
function cppInstantSwitchingLines(member) {
    return [
        ...(member ? [] : ['    bool switchingReadsAsGiven = false;']),
        '    std::vector<double> switchingStage;',
        '    std::vector<double> switchingFinal;',
        '    const auto switchingValues = [&](const std::vector<double>& given, double time) -> const std::vector<double>& {',
        '        if (switchingReadsAsGiven) return given;',
        '        switchingStage = given;',
        '        for (std::size_t block = 0; block < instantBlockStates.size(); ++block) {',
        '            switchingFinal.clear();',
        '            instantSolveBlock(block, konjugate::integrators::InstantSolve::stage, time, switchingStage, switchingFinal);',
        '        }',
        '        return switchingStage;',
        '    };'
    ];
}

// Beside algebraic states, after a jump (a round of resets, an event landed on): resolveConstraintsAfterJump, the algebraic states found
// again by the jump's damped search from the states the jump left, and kept; with parts with conditions on the branches the conditions take
// after the jump: the conditions read from the values found (solving nothing), the states found again on the branches they take, until the
// two agree (eight passes, then the run stops). findAlgebraicStatesAtEvent, at an event a step landed on: on the conditions' new branches
// with parts with conditions, else found at the event from the point kept (the step to it is accepted).
export function cppInstantJumpLines(model) {
    const latched = model.instant.blocks.some((block) => block.latched);
    const names = model.instant.unknowns.map((index) => {
        const record = [...model.stateRecord.values()].find((entry) => entry.globalIndex === index);
        return `${record.node.name}'s ${record.state.symbol ?? record.state.name}`;
    }).join(', ');
    return [
        '    const auto resolveConstraintsAfterJump = [&](double time, std::vector<double>& values) {',
        // Index reduction (stage 7): a jump of a constrained Rate state followed by projection onto the derived conditions, as an impact is.
        ...(model.instant.reduction ? ['        instantProject(time, values);'] : []),
        ...(latched ? [
            '        const bool reading = switchingReadsAsGiven;',
            '        switchingReadsAsGiven = true;',
            '        const std::vector<double> jumpLatches = switching.latches;',
            '        std::vector<double> read = switching.latches;',
            '        instantAccept(konjugate::integrators::InstantSolve::jump, time, values, true);',
            // Each algebraic state's least and greatest value over the passes' solves (the engine's resolveConstraintsAfterJump).
            `        const std::size_t instantUnknowns[] = { ${model.instant.unknowns.join(', ')} };`,
            '        std::vector<double> lowest, highest;',
            '        for (const auto state : instantUnknowns) { lowest.push_back(values[state]); highest.push_back(values[state]); }',
            '        bool settled = false;',
            '        for (std::size_t pass = 0; pass < 8 && !settled; ++pass) {',
            '            switching.relatch(time, values);',
            '            settled = switching.latches == read;',
            '            if (settled) break;',
            '            read = switching.latches;',
            '            instantAccept(konjugate::integrators::InstantSolve::jump, time, values, true);',
            '            for (std::size_t index = 0; index < lowest.size(); ++index) {',
            '                lowest[index] = std::min(lowest[index], values[instantUnknowns[index]]);',
            '                highest[index] = std::max(highest[index], values[instantUnknowns[index]]);',
            '            }',
            '        }',
            '        if (!settled) {',
            '            switching.relatch(time, values);',
            // Every branch's values within a hundred times the solve's accuracy: the conditions that turn kept on the jump's branch, the
            // states found on it, each waiting to move clear of zero as after an event.
            '            bool withinSolve = true;',
            '            for (std::size_t index = 0; index < lowest.size() && withinSolve; ++index) {',
            '                const auto state = instantUnknowns[index];',
            '                withinSolve = highest[index] - lowest[index] <= 100.0 * konjugate::integrators::instantScale(instantSettings, state, values[state]) * konjugate::integrators::instantThreshold(instantSettings);',
            '            }',
            '            if (switching.latches != read && withinSolve) {',
            '                std::vector<std::size_t> turning;',
            '                for (std::size_t index = 0; index < read.size(); ++index) {',
            '                    if (switching.latches[index] == read[index]) continue;',
            '                    switching.latches[index] = jumpLatches[index];',
            '                    turning.push_back(index);',
            '                }',
            '                instantAccept(konjugate::integrators::InstantSolve::jump, time, values, true);',
            '                switching.evaluate(time, values, switching.values);',
            '                for (const auto index : turning) {',
            '                    switching.armed[index] = 0;',
            '                    if (!switching.resetArming.empty() && switching.resetArming[index]) switching.overshoots[index] = std::max(switching.overshoots[index], std::abs(switching.values[index]));',
            '                }',
            `            } else if (switching.latches != read) throw std::runtime_error("At t = " + std::to_string(time) + "${cppStringText(` s the conditions in the equations of ${names} did not settle after a jump: found on one branch, they turn a condition to the other, 8 times over. The equations may have no consistent values there, as with two switches that each turn the other.`)}");`,
            '        }',
            '        switchingReadsAsGiven = reading;'
        ] : ['        instantAccept(konjugate::integrators::InstantSolve::jump, time, values, true);']),
        '    };',
        '    const auto findAlgebraicStatesAtEvent = [&](double time, std::vector<double>& values) {',
        latched ? '        resolveConstraintsAfterJump(time, values);' : '        instantAccept(konjugate::integrators::InstantSolve::stage, time, values, true);',
        '    };'
    ];
}

// Beside algebraic states, the hook at an event a step landed on (the engine's resetHook, or massMatrixHook in the mass-matrix form): what
// the landed state reads of the conditions that flipped there, the algebraic states found at the event, then the resets; in the mass-matrix
// form whether any algebraic state moved, so the method starts again from the values found.
function cppInstantEventHookLines(model, { resets, massMatrix, crossings }) {
    const { unknowns } = model.instant;
    return [
        '    const auto instantEventHook = [&](double resetTime, std::vector<double>& values) {',
        '        switching.landed(resetTime, values);',
        ...(massMatrix ? [
            '        const std::vector<double> before = values;',
            '        findAlgebraicStatesAtEvent(resetTime, values);',
            '        bool changed = false;',
            `        for (const std::size_t state : { ${unknowns.join(', ')} }) {`,
            '            if (std::memcmp(&values[state], &before[state], sizeof(double)) != 0) changed = true;',
            '        }',
            ...(resets ? [`        if (applyWholeResets(resetTime, values${crossings ? ', true' : ''})) changed = true;`] : []),
            '        return changed;'
        ] : [
            '        findAlgebraicStatesAtEvent(resetTime, values);',
            `        return applyWholeResets(resetTime, values${crossings ? ', true' : ''});`
        ]),
        '    };',
        '    ResettingEvents<decltype(switching), decltype(instantEventHook)> resetting{switching, instantEventHook};'
    ];
}

// FMU export under Stiff (src/fmiCodeGen.mjs): what fmi2DoStep needs to take one global step as the engine takes it, Rodas4, Rodas5P or BDF,
// with the same stages, Jacobian, event location and Updates as the plain C++ export. The solver's memory between steps -- Rodas4's
// controller, BDF's table, the conditions' latches -- lives in the model's members; everything else is set up again at each step.
// Returns the integrator headers to paste in, the members, and the body of doStep(currentTime, globalTimeStep).
// The solver's memory an FMU carries from one global step to the next, as lines writing it into its captured state and reading it back
// (fmi2Get/SetFMUstate, fmi3Get/SetFMUState; docs/proposals/oneCompilerEveryPlatform.md, recommendation 11): each field a number, a list
// of numbers (its length first) or a table of them (its rows' count, then each row's length and numbers), every number a double, written
// in order into `snapshot` and read back from `snapshot[cursor++]`. Counts and flags are exact as doubles; a NaN is kept as it is.
function solverMemoryLines(fields) {
    const capture = [];
    const restore = [];
    for (const [kind, member, type = 'double'] of fields) {
        if (kind === 'value') {
            capture.push(`        snapshot.push_back(static_cast<double>(${member}));`);
            restore.push(type === 'bool' ? `        ${member} = snapshot[cursor++] != 0.0;` : `        ${member} = static_cast<${type}>(snapshot[cursor++]);`);
        } else if (kind === 'list') {
            capture.push(`        snapshot.push_back(static_cast<double>(${member}.size()));`, `        for (const auto value : ${member}) snapshot.push_back(static_cast<double>(value));`);
            restore.push(`        ${member}.resize(static_cast<std::size_t>(snapshot[cursor++]));`, `        for (auto& value : ${member}) value = static_cast<${type}>(snapshot[cursor++]);`);
        } else {
            capture.push(`        snapshot.push_back(static_cast<double>(${member}.size()));`,
                `        for (const auto& row : ${member}) {`, '            snapshot.push_back(static_cast<double>(row.size()));', '            for (const double value : row) snapshot.push_back(value);', '        }');
            restore.push(`        ${member}.resize(static_cast<std::size_t>(snapshot[cursor++]));`,
                `        for (auto& row : ${member}) {`, '            row.resize(static_cast<std::size_t>(snapshot[cursor++]));', '            for (double& value : row) value = snapshot[cursor++];', '        }');
        }
    }
    return { capture, restore };
}

// The conditions' latches, where events are located.
const latchMemory = [['value', 'established_', 'bool'], ['list', 'latches_'], ['list', 'armed_', 'unsigned char'], ['list', 'scales_']];

// The end of an FMU's global step under a whole-model method: the conditions' latches kept in the model's members for the next doStep, and
// the step's end beside algebraic states (cppInstantStepEndLines) or the Updates. With parts whose conditions are latched, the step's end
// comes first, while the solves still read the run's latches (instantLatched on the switching's), since it reads the conditions again and
// may turn them (the engine's restage); the latches it leaves are then the ones kept.
function cppFmuStepEndLines(model, providerInfo, { located, instant }) {
    const latched = instant && model.instant.blocks.some((block) => block.latched);
    const keep = located ? [
        '        latches_ = switching.latches;',
        '        armed_ = switching.armed;',
        '        scales_ = switching.scales;',
        '        established_ = true;',
        ...(latched ? ['        instantLatched = &latches_;'] : [])
    ] : [];
    const end = instant ? cppInstantStepEndLines(model, providerInfo, true, null, { time: '(currentTime + globalTimeStep)', updateTime: 'currentTime + globalTimeStep' }) : cppWholeModelUpdateLines(model, providerInfo, 'currentTime + globalTimeStep');
    return located && latched ? [...end, ...keep] : [...keep, ...end];
}

export function cppStiffFmuPieces(model, providers, providerInfo, runConfiguration) {
    const method = methodOf(runConfiguration);
    const bdf = method === 'bdf';
    const fixedSteps = bdf ? 0 : runConfiguration?.stepsPerGlobalStep ?? 0;
    const switching = bdf || !fixedSteps ? latchConditions(model) : [];
    const located = switchingCount(switching) > 0;
    const tolerance = toleranceOf(runConfiguration);
    const absoluteTolerances = absoluteTolerancesOf(model, tolerance.absolute);
    // Algebraic states: kept at every step the method accepts (instantEvents); in the mass-matrix form where the engine takes it, integrated
    // by the method, their absolute tolerances at least the relative one.
    const instant = Boolean(model.instant);
    const massMatrix = massMatrixFormOf(model, runConfiguration, method);
    const corners = Boolean(massMatrix && model.schedules.length);
    if (massMatrix) {
        const own = new Set(model.nodePlans.flatMap((plan) => plan.node.states.filter((state) => state.numerics?.absoluteTolerance !== undefined)
            .map((state) => model.stateRecord.get(state.id).globalIndex)));
        for (const index of model.instant.unknowns) if (!own.has(index)) absoluteTolerances[index] = Math.max(absoluteTolerances[index], tolerance.relative);
    }
    const stageReads = massMatrix ? massMatrix.reads : stageReadsOf(model);
    const exactJacobian = exactJacobianOf(model, stageReads, runConfiguration?.jacobian, massMatrix);
    // Programs in the current format: evaluated at every stage, advanced after every step the method accepts (through its events), as the
    // standalone export writes them (cppWholeModelLoopLines).
    const programs = programEntries(model).length > 0;
    // Beside algebraic states the method is given instantEvents (cppWholeModelLoopLines): the switching conditions or none, and the algebraic
    // states kept at every accepted step, then the programs advanced; in the mass-matrix form a hook at each event finds them there first.
    const instantHook = instant && located && Boolean(massMatrix);
    const events = instant ? 'instantEvents' : programs ? 'programEvents' : located ? 'switching' : null;
    const headers = [
        // Every method's step vectors, which each method's header includes (stepScratch.hpp).
        `${stepScratchCpp.replace(/^#pragma once\n/m, '')}\n`,
        `${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n`,
        `${stiffSystemCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n`,
        `${(bdf ? bdfCpp : rodas4Cpp).replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, '')}\n`,
        // Rodas5P builds on Rodas4's header, pasted just above.
        method === 'rodas5p' ? `${rodas5pCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "rodas4\.hpp"\n/m, '')}\n` : '',
        located ? `${eventsCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : ''
    ].join('');
    const members = [
        `    // ${bdf ? 'BDF' : 'Stiff'}: the solver's memory, carried from one global step to the next as the engine carries it.`,
        ...(bdf ? [
            '    konjugate::integrators::BdfHistory history_;',
            '    konjugate::integrators::BdfStatistics statistics_;',
            // The inputs the table was built under: a host that sets one between steps starts it again, as the engine does when a live
            // parameter changes.
            '    std::vector<double> bdfInputs_;',
            // A program's clock that changed its memory at a global step's end starts the table again at the next, as in the engine.
            ...(programs ? ['    bool programMemoryTicked_ = false;'] : [])
        ] : [
            '    konjugate::integrators::Rodas4Controller controller_;',
            '    konjugate::integrators::Rodas4Statistics statistics_;'
        ]),
        ...(located ? [
            '    std::vector<double> latches_;',
            '    std::vector<unsigned char> armed_;',
            '    std::vector<double> scales_;',
            '    bool established_ = false;',
            ...(bdf ? ['    std::vector<double> bdfLatches_;'] : [])
        ] : [])
    ];
    const nodeIntegratorList = model.nodePlans.map((_plan, nodeIndex) => `stageNode${nodeIndex}`).join(', ');
    const body = [
        '        auto& globalState = state_;',
        '        constexpr std::size_t stepsPerGlobalStep = 1;',
        `        const std::vector<unsigned char> integrated = { ${integratedFlags(model).join(', ')} };`,
        providers.length ? `        double heldValue[${providers.length}] = {};` : null,
        '        const std::vector<double>* stageStates = nullptr;',
        '        std::vector<double>* stageRates = nullptr;',
        '        [[maybe_unused]] std::size_t stageStep = 0;',
        '        [[maybe_unused]] std::size_t stageIndex = 0;',
        '        double stepTime = 0;',
        programs && bdf ? '        bool& programMemoryTicked = programMemoryTicked_;' : null,
        ...((model.patternArrays ?? []).length ? patternArraySetupLines(model, switching, 'cpp', '        ', {
            needsPairsFn: (arr) => arr.resets.length > 0 || arr.hasTwoEndedSwitching, doubleLiteral, pythonStringContents
        }) : []),
        ...cppSwitchingLines(model, switching).map((line) => `    ${line}`),
        ...(located ? [
            '        if (established_) {',
            '            switching.latches = latches_;',
            '            switching.armed = armed_;',
            '            switching.scales = scales_;',
            '            switching.established = true;',
            '        }'
        ] : []),
        ...(instant && located ? [...cppInstantJumpLines(model), ...cppFmuInstantResumeLines(model)].map((line) => `    ${line}`) : []),
        ...(instantHook ? cppInstantEventHookLines(model, { resets: false, massMatrix: true, crossings: false }).map((line) => `    ${line}`) : []),
        ...cppStageLambdas(model, providerInfo, 'konjugate::integrators::StageRejected').split('\n').map((line) => `    ${line}`),
        `        std::vector<std::function<void()>> nodeIntegrators = { ${nodeIntegratorList} };`,
        ...(instant ? cppFmuInstantDeclarations(model, massMatrix, corners, projectsAtAcceptedSteps(model, method, massMatrix), located && model.instant.blocks.some((block) => block.latched)) : []),
        '        const auto evaluateStage = [&](std::size_t internalStep, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
        '            stageStep = internalStep;',
        '            stageIndex = stage;',
        '            stepTime = time;',
        ...cppInstantStageLines(model, massMatrix, '            '),
        '            stageRates = &rates;',
        '            for (auto& integrateNode : nodeIntegrators) integrateNode();',
        massMatrix ? `            for (const std::size_t state : { ${model.instant.unknowns.join(', ')} }) rates[state] = massMatrixResiduals[state];` : null,
        '        };',
        `        const std::vector<std::vector<std::size_t>> errorGroups = { ${errorGroupsOf(model).map((group) => `{ ${group.join(', ')} }`).join(', ')} };`,
        `        const konjugate::integrators::${bdf ? 'BdfTolerance' : 'Rodas4Tolerance'} tolerance{ ${doubleLiteral(tolerance.relative)}, { ${absoluteTolerances.map(doubleLiteral).join(', ')} } };`,
        `        const std::vector<std::vector<std::size_t>> stageReads = { ${stageReads.map((reads) => `{ ${reads.join(', ')} }`).join(', ')} };`,
        ...cppStiffSystemLines(massMatrix, 'makeStiffSystem').map((line) => `    ${line}`),
        ...cppExactJacobianLines(model, exactJacobian).map((line) => `    ${line}`),
        '        const auto evaluateAdaptive = [&](std::size_t evaluation, double time, const std::vector<double>& states, std::vector<double>& rates) {',
        '            evaluateStage(0, evaluation, time, states, rates);',
        '        };',
        '        const auto breakpointsWithin = [&](double from, double to) {',
        '            std::vector<double> times;',
        ...(model.schedules.length ? [
            '            for (const auto& schedule : parameterSchedules) {',
            '                for (std::size_t index = 0; index < schedule.count; ++index) {',
            '                    if (schedule.times[index] > from && schedule.times[index] < to) times.push_back(schedule.times[index]);',
            '                }',
            '            }'
        ] : []),
        '            std::sort(times.begin(), times.end());',
        '            const double gap = std::max(1e-9 * (to - from), 1e3 * std::numeric_limits<double>::epsilon() * std::max(std::abs(from), std::abs(to)));',
        '            std::vector<double> kept;',
        '            for (const double time : times) {',
        '                if (time - from <= gap || to - time <= gap) continue;',
        '                if (!kept.empty() && time - kept.back() <= gap) continue;',
        '                kept.push_back(time);',
        '            }',
        '            return kept;',
        '        };',
        '        const double endTime = currentTime + globalTimeStep;',
        ...(located && instant ? ['        if (!switching.established) switchingReadsAsGiven = true;'] : []),
        located ? '        switching.beginGlobalStep(currentTime, globalState);' : null,
        ...(located && instant ? ['        switchingReadsAsGiven = false;'] : []),
        ...(programs ? cppAdvanceProgramsLambda(model, providerInfo).map((line) => `    ${line}`) : []),
        ...(programs && !instant ? [
            located ? null : `        konjugate::integrators::${bdf ? 'BdfNoEvents' : 'Rodas4NoEvents'} noEvents;`,
            `        ProgramStepEvents<std::remove_reference_t<decltype(${located ? 'switching' : 'noEvents'})>, decltype(advancePrograms)> programEvents{${located ? 'switching' : 'noEvents'}, advancePrograms};`
        ].filter(Boolean) : []),
        ...(instant ? cppFmuInstantEventsLines({ located, programs, inner: instantHook ? 'resetting' : 'switching', noEvents: bdf ? 'BdfNoEvents' : 'Rodas4NoEvents', massMatrix: Boolean(massMatrix), project: projectsAtAcceptedSteps(model, method, massMatrix) }) : []),
        ...(corners ? cppCornersAtEndsLines().map((line) => `    ${line}`) : []),
        corners ? '        cornersAtEnds(currentTime, endTime);' : null,
        ...(bdf ? [
            '        // The table starts again where a schedule turns a corner at this very instant, where a host set an input since the last',
            '        // step, and where a condition changed between steps, as the engine starts it.',
            '        const auto around = breakpointsWithin(currentTime - globalTimeStep, currentTime + globalTimeStep);',
            '        const std::vector<double> inputs = currentInputs();',
            '        const bool restart = std::any_of(around.begin(), around.end(), [&](double time) {',
            '            return std::abs(time - currentTime) <= std::max(1e-9 * globalTimeStep, 1e3 * std::numeric_limits<double>::epsilon() * std::abs(currentTime));',
            `        }) || inputs != bdfInputs_${located ? ' || (established_ && switching.latches != bdfLatches_)' : ''}${programs ? ' || programMemoryTicked' : ''};`,
            programs ? '        programMemoryTicked = false;' : null,
            `        konjugate::integrators::bdfGlobalStep${events ? 'WithEvents' : ''}(currentTime, endTime, globalState, system, tolerance, breakpointsWithin(currentTime, endTime), {}, restart,`,
            `            history_, statistics_,${events ? ` ${events},` : ''} evaluateAdaptive, [](double, const std::vector<double>&) {});`,
            '        bdfInputs_ = inputs;',
            ...(located ? ['        bdfLatches_ = switching.latches;'] : [])
        ] : [
            `        constexpr std::size_t fixedSteps = ${fixedSteps};`,
            `        constexpr bool readsTime = ${stagesReadTime(model)};`,
            `        konjugate::integrators::${method === 'rodas5p' ? 'rodas5p' : 'rodas4'}GlobalStep${events ? 'WithEvents' : ''}(currentTime, endTime, globalState, system, tolerance,`,
            `            fixedSteps ? std::vector<double>{} : breakpointsWithin(currentTime, endTime), {}, fixedSteps, readsTime, controller_, statistics_,${events ? ` ${events},` : ''}`,
            '            evaluateAdaptive, [](double, const std::vector<double>&) {});'
        ]),
        ...cppFmuStepEndLines(model, providerInfo, { located, instant })
    ].filter((line) => line !== null);
    const memory = solverMemoryLines([
        ...(bdf ? [
            ['value', 'history_.order', 'std::size_t'], ['value', 'history_.step'], ['value', 'history_.equalSteps', 'std::size_t'],
            ['table', 'history_.differences'], ['list', 'history_.reached'], ['list', 'bdfInputs_'],
            ...(programs ? [['value', 'programMemoryTicked_', 'bool']] : [])
        ] : [['value', 'controller_.proposedStep'], ['value', 'controller_.previousError'], ['value', 'controller_.previousStep']]),
        ...(located ? latchMemory : []),
        ...(located && bdf ? [['list', 'bdfLatches_']] : [])
    ]);
    return { headers: `${headers}${instantHook ? resettingEventsCpp : ''}`, members, body, bdf, memory, massMatrix, instantResumes: instant && located };
}

// An FMU under Runge–Kutta 4 or Adaptive (Dormand–Prince 5(4), Tsit5) takes each global step inside fmi2DoStep/fmi3DoStep with the same
// pasted integrators as the standalone export (cppWholeModelLoopLines), one global step a call, as the engine takes it: Adaptive's step
// controller, stiffness test and statistics, and every condition's latch where events are located, are kept in the model's members from
// one global step to the next, as the engine keeps them (docs/proposals/oneCompilerEveryPlatform.md, recommendation 9).
export function cppExplicitFmuPieces(model, providers, providerInfo, runConfiguration) {
    const method = methodOf(runConfiguration);
    const adaptive = isExplicitPair(method);
    const fixedSteps = adaptive ? runConfiguration?.stepsPerGlobalStep ?? 0 : 0;
    // Event location, as the engine: under Runge–Kutta 4, and Adaptive with its error control on.
    const switching = method === 'rungeKutta4' || (adaptive && !fixedSteps) ? latchConditions(model) : [];
    const located = switchingCount(switching) > 0;
    const tolerance = toleranceOf(runConfiguration);
    // Programs in the current format, as for Stiff (cppStiffFmuPieces).
    const programs = programEntries(model).length > 0;
    // Algebraic states: kept at every step Adaptive accepts (instantEvents) and after every internal step of Runge–Kutta 4.
    const instant = Boolean(model.instant);
    const events = instant ? (adaptive ? 'instantEvents' : null) : programs ? 'programEvents' : located ? 'switching' : null;
    const headers = [
        // Every method's step vectors, which each method's header includes (stepScratch.hpp).
        method === 'rungeKutta4' || adaptive || located ? `${stepScratchCpp.replace(/^#pragma once\n/m, '')}\n` : '',
        method === 'rungeKutta4' ? `${rungeKutta4Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : '',
        adaptive ? `${dormandPrince54Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : '',
        // Tsit5 builds on Dormand–Prince 5(4)'s header, pasted just above.
        method === 'tsit5' ? `${tsit5Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "dormandPrince54\.hpp"\n/m, '')}\n` : '',
        located ? `${eventsCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : ''
    ].join('');
    const members = [
        ...(adaptive ? [
            '    // Adaptive: the step controller\'s memory, its stiffness test and the work done, carried from one global step to the next.',
            '    konjugate::integrators::DormandPrince54Controller controller_;',
            '    konjugate::integrators::DormandPrince54Stiffness stiffness_;',
            '    konjugate::integrators::DormandPrince54Statistics statistics_;'
        ] : []),
        ...(located ? [
            '    // Every condition\'s latch, carried from one global step to the next.',
            '    std::vector<double> latches_;',
            '    std::vector<unsigned char> armed_;',
            '    std::vector<double> scales_;',
            '    bool established_ = false;'
        ] : [])
    ];
    const nodeIntegratorList = model.nodePlans.map((_plan, nodeIndex) => `stageNode${nodeIndex}`).join(', ');
    const rungeKutta4Call = (start, size, steps, evaluate) => (located
        ? `konjugate::integrators::rungeKutta4GlobalStepWithEvents(${start}, ${size}, ${steps}, globalState, integrated, switching, ${evaluate});`
        : `konjugate::integrators::rungeKutta4GlobalStep(${start}, ${size}, ${steps}, globalState, integrated, ${evaluate});`);
    const body = [
        '        auto& globalState = state_;',
        // Under Adaptive a program evaluated at stages is given the global step, as the engine gives it.
        `        constexpr std::size_t stepsPerGlobalStep = ${adaptive ? 1 : stepsPerGlobalStepOf(runConfiguration)};`,
        `        const std::vector<unsigned char> integrated = { ${integratedFlags(model).join(', ')} };`,
        providers.length ? `        double heldValue[${providers.length}] = {};` : null,
        '        const std::vector<double>* stageStates = nullptr;',
        '        std::vector<double>* stageRates = nullptr;',
        '        [[maybe_unused]] std::size_t stageStep = 0;',
        '        [[maybe_unused]] std::size_t stageIndex = 0;',
        '        double stepTime = 0;',
        ...((model.patternArrays ?? []).length ? patternArraySetupLines(model, switching, 'cpp', '        ', {
            needsPairsFn: (arr) => arr.resets.length > 0 || arr.hasTwoEndedSwitching, doubleLiteral, pythonStringContents
        }) : []),
        ...cppSwitchingLines(model, switching).map((line) => `    ${line}`),
        ...(located ? [
            '        if (established_) {',
            '            switching.latches = latches_;',
            '            switching.armed = armed_;',
            '            switching.scales = scales_;',
            '            switching.established = true;',
            '        }'
        ] : []),
        ...(instant && located ? [...cppInstantJumpLines(model), ...cppFmuInstantResumeLines(model)].map((line) => `    ${line}`) : []),
        ...cppStageLambdas(model, providerInfo, adaptive ? 'konjugate::integrators::StageRejected' : 'std::runtime_error').split('\n').map((line) => `    ${line}`),
        `        std::vector<std::function<void()>> nodeIntegrators = { ${nodeIntegratorList} };`,
        ...(instant ? cppFmuInstantDeclarations(model, null, false, projectsAtAcceptedSteps(model, method, null)) : []),
        '        const auto evaluateStage = [&](std::size_t internalStep, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
        '            stageStep = internalStep;',
        '            stageIndex = stage;',
        '            stepTime = time;',
        ...cppInstantStageLines(model, null, '            '),
        '            stageRates = &rates;',
        '            for (auto& integrateNode : nodeIntegrators) integrateNode();',
        '        };',
        ...(adaptive ? [
            '        // Adaptive: its error norm summed node by node, in the engine\'s order, and its tolerances.',
            `        const std::vector<std::vector<std::size_t>> errorGroups = { ${errorGroupsOf(model).map((group) => `{ ${group.join(', ')} }`).join(', ')} };`,
            `        const konjugate::integrators::DormandPrince54Tolerance tolerance{ ${doubleLiteral(tolerance.relative)}, { ${absoluteTolerancesOf(model, tolerance.absolute).map(doubleLiteral).join(', ')} } };`,
            `        constexpr std::size_t fixedSteps = ${fixedSteps};`,
            '        const auto evaluateAdaptive = [&](std::size_t evaluation, double time, const std::vector<double>& states, std::vector<double>& rates) {',
            '            evaluateStage(0, evaluation, time, states, rates);',
            '        };',
            '        const auto breakpointsWithin = [&](double from, double to) {',
            '            std::vector<double> times;',
            ...(model.schedules.length ? [
                '            for (const auto& schedule : parameterSchedules) {',
                '                for (std::size_t index = 0; index < schedule.count; ++index) {',
                '                    if (schedule.times[index] > from && schedule.times[index] < to) times.push_back(schedule.times[index]);',
                '                }',
                '            }'
            ] : []),
            '            std::sort(times.begin(), times.end());',
            '            const double gap = std::max(1e-9 * (to - from), 1e3 * std::numeric_limits<double>::epsilon() * std::max(std::abs(from), std::abs(to)));',
            '            std::vector<double> kept;',
            '            for (const double time : times) {',
            '                if (time - from <= gap || to - time <= gap) continue;',
            '                if (!kept.empty() && time - kept.back() <= gap) continue;',
            '                kept.push_back(time);',
            '            }',
            '            return kept;',
            '        };',
            '        const double endTime = currentTime + globalTimeStep;'
        ] : []),
        ...(located && instant ? ['        if (!switching.established) switchingReadsAsGiven = true;'] : []),
        located ? '        switching.beginGlobalStep(currentTime, globalState);' : null,
        ...(located && instant ? ['        switchingReadsAsGiven = false;'] : []),
        ...(programs ? cppAdvanceProgramsLambda(model, providerInfo).map((line) => `    ${line}`) : []),
        ...(programs && adaptive && !instant ? [
            located ? null : '        konjugate::integrators::DormandPrince54NoEvents noEvents;',
            `        ProgramStepEvents<std::remove_reference_t<decltype(${located ? 'switching' : 'noEvents'})>, decltype(advancePrograms)> programEvents{${located ? 'switching' : 'noEvents'}, advancePrograms};`
        ].filter(Boolean) : []),
        ...(instant ? cppFmuInstantEventsLines({ located, programs, inner: 'switching', noEvents: 'DormandPrince54NoEvents', massMatrix: false, events: adaptive, project: projectsAtAcceptedSteps(model, method, null) }) : []),
        adaptive
            ? [`        konjugate::integrators::${method === 'tsit5' ? 'tsit5' : 'dormandPrince54'}GlobalStep${events ? 'WithEvents' : ''}(currentTime, endTime, globalState, integrated, errorGroups, tolerance,`,
                `            fixedSteps ? std::vector<double>{} : breakpointsWithin(currentTime, endTime), {}, fixedSteps, controller_, stiffness_, statistics_,${events ? ` ${events},` : ''}`,
                '            evaluateAdaptive, [](double, const std::vector<double>&) {});'].join('\n')
            : instant
                // Algebraic states are kept after every internal step: the global step taken as its internal steps one at a time.
                ? ['        {',
                    '            const double internal = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
                    '            for (std::size_t internalStep = 0; internalStep < stepsPerGlobalStep; ++internalStep) {',
                    '                const double start = currentTime + static_cast<double>(internalStep) * internal;',
                    '                const auto evaluateInternal = [&](std::size_t, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
                    '                    evaluateStage(internalStep, stage, time, states, rates);',
                    '                };',
                    `                ${rungeKutta4Call('start', 'internal', '1', 'evaluateInternal')}`,
                    '                const double end = internalStep + 1 == stepsPerGlobalStep ? currentTime + globalTimeStep : currentTime + static_cast<double>(internalStep + 1) * internal;',
                    `                ${programs ? 'instantStepAccepted' : 'instantAccepted'}(end, internal, globalState);`,
                    '            }',
                    '        }'].join('\n')
            : programs
                // A program that remembers is advanced after every internal step: the global step taken as its internal steps one at a
                // time, the same arithmetic in the same order, as the engine takes it.
                ? ['        if (programsAdvanceEachStep) {',
                    '            const double internal = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
                    '            for (std::size_t internalStep = 0; internalStep < stepsPerGlobalStep; ++internalStep) {',
                    '                const double start = currentTime + static_cast<double>(internalStep) * internal;',
                    '                const auto evaluateInternal = [&](std::size_t, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
                    '                    evaluateStage(internalStep, stage, time, states, rates);',
                    '                };',
                    `                ${rungeKutta4Call('start', 'internal', '1', 'evaluateInternal')}`,
                    '                const double end = internalStep + 1 == stepsPerGlobalStep ? currentTime + globalTimeStep : currentTime + static_cast<double>(internalStep + 1) * internal;',
                    '                advancePrograms(end, internal, globalState);',
                    '            }',
                    '        } else {',
                    `            ${rungeKutta4Call('currentTime', 'globalTimeStep', 'stepsPerGlobalStep', 'evaluateStage')}`,
                    '        }'].join('\n')
                : `        ${rungeKutta4Call('currentTime', 'globalTimeStep', 'stepsPerGlobalStep', 'evaluateStage')}`,
        ...cppFmuStepEndLines(model, providerInfo, { located, instant })
    ].filter((line) => line !== null);
    const memory = solverMemoryLines([
        ...(adaptive ? [
            ['value', 'controller_.proposedStep'], ['value', 'controller_.previousError'],
            ['value', 'stiffness_.stiffSteps', 'std::size_t'], ['value', 'stiffness_.nonStiffSteps', 'std::size_t'], ['value', 'stiffness_.detectedAt']
        ] : []),
        ...(located ? latchMemory : [])
    ]);
    return { headers, members, body, memory, instantResumes: instant && located };
}

// Index reduction (stage 7): whether the method projects the states onto the derived conditions at every step it accepts (in its own
// vector, the step's end evaluated again when they moved): Dormand–Prince 5(4), Tsit5 and the Rosenbrock methods outside the mass-matrix
// form, and Runge–Kutta 4 at its internal steps; BDF and the mass-matrix form at each global step's end only, as Euler (the engine's
// projectAtAcceptedSteps).
export function projectsAtAcceptedSteps(model, method, massMatrix) {
    return Boolean(model.instant?.reduction) && !massMatrix && ['dormandPrince54', 'tsit5', 'rodas4', 'rodas5p', 'rungeKutta4'].includes(method);
}

// An accepted step's hook beside algebraic states (`indent` in): with `project`, the states projected first, in the method's vector.
function cppInstantAcceptedLines(indent, project, programs) {
    return [
        `${indent}const auto ${programs ? 'instantStepAccepted' : 'instantAccepted'} = [&](double time, double${programs ? ' size' : ''}, const std::vector<double>& states) {`,
        ...(project ? [`${indent}    const bool projected = instantProject(time, const_cast<std::vector<double>&>(states));`] : []),
        `${indent}    instantScratch = states;`,
        `${indent}    instantAccept(konjugate::integrators::InstantSolve::stage, time, instantScratch, true);`,
        ...(programs ? (project ? [`${indent}    const bool changed = advancePrograms(time, size, instantScratch);`, `${indent}    return projected || changed;`] : [`${indent}    return advancePrograms(time, size, instantScratch);`])
            : [`${indent}    return ${project ? 'projected' : 'false'};`]),
        `${indent}};`
    ];
}

// Beside algebraic states with events located, in an FMU's doStep once the conditions' latches are restored (8 spaces in, before the
// indent): a state restored kept again where it is with the residual it was kept with (instantKeepRestored), and a value a host set since the last step found again (resolveConstraintsAfterJump,
// as the engine's settleIfParametersChanged), with the latches the run holds (src/fmiCodeGen.mjs leaves these to here).
function cppFmuInstantResumeLines(model) {
    return [
        '    if (instantRestored_) {',
        '        instantRestored_ = false;',
        '        instantKeepRestored(currentTime, globalState);',
        '    }',
        '    if (instantChanged_) {',
        '        instantChanged_ = false;',
        '        resolveConstraintsAfterJump(currentTime, globalState);',
        '    }'
    ];
}

// Beside algebraic states, in an FMU's doStep: the events its method is given (cppWholeModelLoopLines' instantEvents), and the programs
// advanced from the accepted step's values with the algebraic states found and kept.
function cppFmuInstantEventsLines({ located, programs, inner, noEvents, massMatrix, events = true, project = false }) {
    return [
        ...(programs ? cppInstantAcceptedLines('        ', project, true) : []),
        ...(events ? [
            ...(located ? [] : [`        konjugate::integrators::${noEvents} noEvents;`]),
            `        InstantStepEvents<std::remove_reference_t<decltype(${located ? inner : 'noEvents'})>, decltype(${programs ? 'instantStepAccepted' : 'instantAccepted'})> instantEvents{${located ? inner : 'noEvents'}, ${programs ? 'instantStepAccepted' : 'instantAccepted'}};`,
            ...(massMatrix ? ['        instantEvents.onRestart = instantRestart;'] : [])
        ] : [])
    ];
}

// Beside algebraic states, in an FMU's doStep (8 spaces in): a stage's values with them found, and an accepted step's, where they are kept.
function cppFmuInstantDeclarations(model, massMatrix, corners, project = false, latched = false) {
    return [
        '        std::vector<double> instantStage;',
        '        std::vector<double> instantScratch;',
        ...cppInstantAcceptedLines('        ', project, false),
        ...(massMatrix ? cppMassMatrixLines(model, corners, { restartLater: latched }).map((line) => `    ${line}`) : []),
        ...(massMatrix && latched ? cppInstantRestartLines(model, true).map((line) => `    ${line}`) : [])
    ];
}

// A stage's values beside algebraic states (8 spaces in, inside evaluateStage): found in a copy of its states; in the mass-matrix form read
// as given, their residuals worked out for their slots.
function cppInstantStageLines(model, massMatrix, indent = '        ') {
    if (!model.instant) return [`${indent}stageStates = &states;`];
    return massMatrix ? [`${indent}instantResiduals(time, states);`, `${indent}stageStates = &states;`]
        : [`${indent}instantStage = states;`, `${indent}instantSolveAll(konjugate::integrators::InstantSolve::stage, time, instantStage);`, `${indent}stageStates = &instantStage;`];
}

// The stiff method's system: in the mass-matrix form the algebraic states integrated beside the Rate states, marked algebraic, their error
// in a group of their own after the nodes' (makeStiffSystem's four-argument form, as the engine makes it).
function cppStiffSystemLines(massMatrix, maker) {
    if (!massMatrix) return [`    auto system = konjugate::integrators::${maker}(integrated, stageReads, errorGroups);`];
    return [
        '    // The mass-matrix form: the algebraic states integrated too, M zero on their rows, their error measured in a group of their own.',
        `    const std::vector<unsigned char> massIntegrated = { ${massMatrix.integrated.join(', ')} };`,
        `    const std::vector<unsigned char> algebraicStates = { ${massMatrix.algebraic.join(', ')} };`,
        `    const std::vector<std::vector<std::size_t>> massErrorGroups = { ${massMatrix.errorGroups.map((group) => `{ ${group.join(', ')} }`).join(', ')} };`,
        '    auto system = konjugate::integrators::makeStiffSystem(massIntegrated, stageReads, massErrorGroups, algebraicStates);'
    ];
}

// The mass-matrix form's own declarations (withResidualValues, massMatrixRestart and cornersAtEnds in engine/src/simulationRunner.cpp):
//   instantResiduals(time, states)  every block's residuals at the states as given, at residualTime(time), into massMatrixResiduals,
//   instantRestart(time, values)    the algebraic states found again where the method starts over with no event (a schedule's corner),
//                                   whether any moved,
//   cornersAtEnds(from, to)         a schedule's corner within a rounding of the global step's ends: read on the step's side of it, and at
//                                   the start the algebraic states found again after it.
function cppMassMatrixLines(model, corners, { restartLater = false } = {}) {
    const { unknowns } = model.instant;
    return [
        `    std::vector<double> massMatrixResiduals(${model.globalStateCount}, 0.0);`,
        '    std::vector<double> massMatrixScratch;',
        '    std::vector<double> massMatrixY;',
        '    std::vector<double> massMatrixR;',
        ...(corners ? [
            '    double cornerAfterStart = std::numeric_limits<double>::quiet_NaN();',
            '    double cornerBeforeEnd = std::numeric_limits<double>::quiet_NaN();',
            '    double cornerEnd = std::numeric_limits<double>::quiet_NaN();',
            '    const auto residualTime = [&](double time) {',
            '        if (time < cornerAfterStart) return cornerAfterStart;',
            '        if (time >= cornerBeforeEnd && time < cornerEnd) return std::nextafter(cornerBeforeEnd, -std::numeric_limits<double>::infinity());',
            '        return time;',
            '    };'
        ] : ['    const auto residualTime = [](double time) { return time; };']),
        '    const auto instantResiduals = [&](double givenTime, const std::vector<double>& states) {',
        '        const double time = residualTime(givenTime);',
        ...(heldPartsOf(model).length ? ['        std::fill(instantHeldSet.begin(), instantHeldSet.end(), 0);'] : []),
        '        massMatrixScratch = states;',
        '        std::fill(massMatrixResiduals.begin(), massMatrixResiduals.end(), 0.0);',
        '        for (std::size_t block = 0; block < instantBlockStates.size(); ++block) {',
        '            const auto& blockStates = instantBlockStates[block];',
        '            massMatrixY.resize(blockStates.size());',
        '            massMatrixR.assign(blockStates.size(), 0.0);',
        '            for (std::size_t unknown = 0; unknown < blockStates.size(); ++unknown) massMatrixY[unknown] = massMatrixScratch[blockStates[unknown]];',
        '            try {',
        '                instantResidual(block, massMatrixScratch, time, massMatrixY, massMatrixR);',
        '            } catch (const InstantPartNonFinite& error) {',
        '                throw konjugate::integrators::StageRejected(error.what());',
        '            }',
        '            for (std::size_t row = 0; row < blockStates.size(); ++row) massMatrixResiduals[blockStates[row]] = massMatrixR[row];',
        '        }',
        '    };',
        ...(restartLater ? [] : cppInstantRestartLines(model, false)),
    ];
}

// instantRestart(time, values): the algebraic states found again where the mass-matrix form starts over with no event; with parts whose
// conditions are latched (`latched`), as at an event, on the branches the conditions take after the jump (findAlgebraicStatesAtEvent, so
// declared after it), as the engine's massMatrixRestart does.
function cppInstantRestartLines(model, latched) {
    return [
        '    const auto instantRestart = [&](double time, std::vector<double>& values) {',
        '        const std::vector<double> before = values;',
        latched ? '        findAlgebraicStatesAtEvent(time, values);' : '        instantAccept(konjugate::integrators::InstantSolve::stage, time, values, true);',
        '        bool changed = false;',
        `        for (const std::size_t state : { ${model.instant.unknowns.join(', ')} }) {`,
        '            if (std::memcmp(&values[state], &before[state], sizeof(double)) != 0) changed = true;',
        '        }',
        '        return changed;',
        '    };'
    ];
}

// cornersAtEnds(from, to), declared after breakpointsWithin, which it reads.
function cppCornersAtEndsLines() {
    return [
            '    const auto cornersAtEnds = [&](double from, double to) {',
            '        cornerAfterStart = cornerBeforeEnd = cornerEnd = std::numeric_limits<double>::quiet_NaN();',
            '        const auto near = [&](double corner, double at) {',
            '            return std::abs(corner - at) <= std::max(1e-9 * globalTimeStep, 1e3 * std::numeric_limits<double>::epsilon() * std::abs(at));',
            '        };',
            '        bool atStart = false;',
            '        for (const double corner : breakpointsWithin(from - globalTimeStep, to + globalTimeStep)) {',
            '            if (near(corner, from)) {',
            '                atStart = true;',
            '                if (corner > from) cornerAfterStart = corner;',
            '            }',
            '            if (near(corner, to) && corner < to) {',
            '                cornerBeforeEnd = corner;',
            '                cornerEnd = to;',
            '            }',
            '        }',
            '        if (atStart) instantRestart(std::isnan(cornerAfterStart) ? from : cornerAfterStart, globalState);',
            '    };'
    ];
}

function cppWholeModelLoopLines(model, providers, providerInfo, meta) {
    const located = switchingCount(meta.switching) > 0;
    // With resets the method is given `resetting`, the switching conditions with the resets applied at the events located.
    const withResets = hasWholeResets(meta.switching);
    // Beside algebraic states: at an event with resets, or in the mass-matrix form, a hook that finds them there first (instantEventHook).
    const instantHook = Boolean(model.instant) && located && (withResets || Boolean(meta.massMatrix));
    const switchingEvents = withResets || instantHook ? 'resetting' : 'switching';
    const nodeIntegratorList = model.nodePlans.map((_plan, nodeIndex) => `stageNode${nodeIndex}`).join(', ');
    const adaptive = isExplicitPair(meta.method);
    const bdf = meta.method === 'bdf';
    const stiff = isRosenbrock(meta.method) || bdf;
    // Programs in the current format: evaluated at every stage, advanced after every step the method accepts (through its events), their
    // clocks ticking and their Updates set at each global step's end.
    const programs = programEntries(model).length > 0;
    // Algebraic states: kept at every step the method accepts (instantEvents), as the engine keeps them.
    const instant = Boolean(model.instant);
    // The mass-matrix form (stage 8): the algebraic states integrated by the method, each evaluation giving their residuals.
    const massMatrix = meta.massMatrix ?? null;
    const corners = Boolean(massMatrix && model.schedules.length);
    // With parts whose conditions are latched, the restart finds the algebraic states as at an event, declared after that.
    const latchedRestart = Boolean(massMatrix && located && model.instant.blocks.some((block) => block.latched));
    // Beside algebraic states the method is given instantEvents: the switching conditions (with the resets) or none, and after every step it
    // accepts the algebraic states found and kept there, then the programs advanced (the engine's ProgramStepEvents).
    const events = instant ? (adaptive || stiff ? 'instantEvents' : null) : programs ? (withResets ? 'programResetting' : 'programEvents') : located ? switchingEvents : null;
    const withEvents = events ? 'WithEvents' : '';
    const eventsArgument = events ? ` ${events},` : '';
    const noEvents = adaptive ? 'DormandPrince54NoEvents' : bdf ? 'BdfNoEvents' : 'Rodas4NoEvents';
    const instantInner = located ? switchingEvents : 'noEvents';
    const programEventLines = instant ? (adaptive || stiff ? [
        located ? null : `        konjugate::integrators::${noEvents} noEvents;`,
        `        InstantStepEvents<std::remove_reference_t<decltype(${instantInner})>, decltype(${programs ? 'instantStepAccepted' : 'instantAccepted'})> instantEvents{${instantInner}, ${programs ? 'instantStepAccepted' : 'instantAccepted'}};`,
        massMatrix ? '        instantEvents.onRestart = instantRestart;' : null
    ].filter(Boolean) : []) : programs && (adaptive || stiff) ? [
        located ? null : `        konjugate::integrators::${noEvents} noEvents;`,
        `        ProgramStepEvents<std::remove_reference_t<decltype(${located ? 'switching' : 'noEvents'})>, decltype(advancePrograms)> programEvents{${located ? 'switching' : 'noEvents'}, advancePrograms};`,
        withResets ? '        ResettingEvents<decltype(programEvents), decltype(applyEventResets)> programResetting{programEvents, applyEventResets};' : null
    ].filter(Boolean) : [];
    const rungeKutta4Call = (start, size, steps, evaluate) => (located
        ? `konjugate::integrators::rungeKutta4GlobalStepWithEvents(${start}, ${size}, ${steps}, globalState, integrated, ${switchingEvents}, ${evaluate});`
        : `konjugate::integrators::rungeKutta4GlobalStep(${start}, ${size}, ${steps}, globalState, integrated, ${evaluate});`);
    return [
        `    // ${integrationMethod(meta.method).summaryName}, the whole model at once: every node evaluated at each stage from every node's`,
        '    // stage values. Values set from other states (Updates) hold through the stages and are set at each global step\'s end.',
        // Under Adaptive and Stiff a program evaluated at stages is given the global step, as the engine gives it.
        `    constexpr std::size_t stepsPerGlobalStep = ${adaptive || stiff ? 1 : meta.stepsPerGlobalStep};`,
        `    const std::vector<unsigned char> integrated = { ${integratedFlags(model).join(', ')} };`,
        providers.length ? `    double heldValue[${providers.length}] = {};` : null,
        '    const std::vector<double>* stageStates = nullptr;',
        '    std::vector<double>* stageRates = nullptr;',
        // Algebraic states: a stage's values with them found, and an accepted step's, where they are kept (acceptedStageValues).
        ...(instant ? [
            '    std::vector<double> instantStage;',
            '    std::vector<double> instantScratch;',
            ...cppInstantAcceptedLines('    ', projectsAtAcceptedSteps(model, meta.method, massMatrix), false)
        ] : []),
        ...(massMatrix ? cppMassMatrixLines(model, corners, { restartLater: latchedRestart }) : []),
        '    [[maybe_unused]] std::size_t stageStep = 0;',
        '    [[maybe_unused]] std::size_t stageIndex = 0;',
        '    double stepTime = 0;',
        ...((model.patternArrays ?? []).length ? patternArraySetupLines(model, meta.switching, 'cpp', '    ', {
            needsPairsFn: (arr) => arr.resets.length > 0 || arr.hasTwoEndedSwitching, doubleLiteral, pythonStringContents
        }) : []),
        ...cppSwitchingLines(model, meta.switching ?? []),
        ...(instant && located ? cppInstantJumpLines(model) : []),
        ...(latchedRestart ? cppInstantRestartLines(model, true) : []),
        ...cppWholeResetLines(model, meta.switching ?? [], { eventHook: instantHook }),
        ...(instantHook ? cppInstantEventHookLines(model, { resets: withResets, massMatrix: Boolean(massMatrix), crossings: hasWholeCrossings(meta.switching) }) : []),
        cppStageLambdas(model, providerInfo, adaptive || stiff ? 'konjugate::integrators::StageRejected' : 'std::runtime_error'),
        `    std::vector<std::function<void()>> nodeIntegrators = { ${nodeIntegratorList} };`,
        '    const auto evaluateStage = [&](std::size_t internalStep, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
        '        stageStep = internalStep;',
        '        stageIndex = stage;',
        '        stepTime = time;',
        // The algebraic states found at the stage, in a copy of its states, from the point kept last (withStageValues).
        ...(massMatrix ? ['        instantResiduals(time, states);', '        stageStates = &states;']
            : instant ? ['        instantStage = states;', '        instantSolveAll(konjugate::integrators::InstantSolve::stage, time, instantStage);', '        stageStates = &instantStage;'] : ['        stageStates = &states;']),
        '        stageRates = &rates;',
        cppStageDispatchLines(meta.parallelism).join('\n'),
        // The mass-matrix form: an algebraic state's slot holds its residual, written last.
        massMatrix ? `        for (const std::size_t state : { ${model.instant.unknowns.join(', ')} }) rates[state] = massMatrixResiduals[state];` : null,
        '    };',
        ...(adaptive || stiff ? [
            `    // ${adaptive ? 'Adaptive' : bdf ? 'BDF' : 'Stiff'}: its error norm summed node by node, in the engine's order; its tolerances; and ${bdf ? 'its table of differences' : 'the controller\'s memory'}, carried`,
            '    // from one global step to the next. Its first evaluation of a global step is at its start, where held programs are evaluated.',
            `    const std::vector<std::vector<std::size_t>> errorGroups = { ${errorGroupsOf(model).map((group) => `{ ${group.join(', ')} }`).join(', ')} };`,
            ...(adaptive ? [
                `    const konjugate::integrators::DormandPrince54Tolerance tolerance{ ${doubleLiteral(meta.tolerance.relative)}, { ${meta.absoluteTolerances.map(doubleLiteral).join(', ')} } };`,
                `    constexpr std::size_t fixedSteps = ${meta.fixedSteps};`,
                '    konjugate::integrators::DormandPrince54Controller controller;',
                '    konjugate::integrators::DormandPrince54Stiffness stiffness;',
                '    konjugate::integrators::DormandPrince54Statistics statistics;'
            ] : bdf ? [
                `    const konjugate::integrators::BdfTolerance tolerance{ ${doubleLiteral(meta.tolerance.relative)}, { ${meta.absoluteTolerances.map(doubleLiteral).join(', ')} } };`,
                '    // The Jacobian\'s structure from the model\'s graph: the states each state\'s derivative reads.',
                `    const std::vector<std::vector<std::size_t>> stageReads = { ${meta.stageReads.map((reads) => `{ ${reads.join(', ')} }`).join(', ')} };`,
                ...cppStiffSystemLines(massMatrix, 'makeStiffSystem'),
                ...cppExactJacobianLines(model, meta.exactJacobian),
                '    konjugate::integrators::BdfHistory history;',
                '    konjugate::integrators::BdfStatistics statistics;',
                // The conditions' latches the table was built under: one that flips at a global step's start starts it again, as in the engine.
                ...(switchingCount(meta.switching) > 0 ? ['    std::vector<double> bdfLatches = switching.latches;'] : [])
            ] : [
                `    const konjugate::integrators::Rodas4Tolerance tolerance{ ${doubleLiteral(meta.tolerance.relative)}, { ${meta.absoluteTolerances.map(doubleLiteral).join(', ')} } };`,
                `    constexpr std::size_t fixedSteps = ${meta.fixedSteps};`,
                '    // The Jacobian\'s structure from the model\'s graph: the states each state\'s derivative reads at a stage.',
                `    const std::vector<std::vector<std::size_t>> stageReads = { ${meta.stageReads.map((reads) => `{ ${reads.join(', ')} }`).join(', ')} };`,
                ...cppStiffSystemLines(massMatrix, 'makeRodas4System'),
                ...cppExactJacobianLines(model, meta.exactJacobian),
                `    constexpr bool readsTime = ${meta.stagesReadTime};`,
                '    konjugate::integrators::Rodas4Controller controller;',
                '    konjugate::integrators::Rodas4Statistics statistics;'
            ]),
            '    const auto evaluateAdaptive = [&](std::size_t evaluation, double time, const std::vector<double>& states, std::vector<double>& rates) {',
            '        evaluateStage(0, evaluation, time, states, rates);',
            '    };',
            // Where a stored schedule jumps or turns, as the engine finds them (scheduleBreakpoints): every step lands there.
            '    const auto breakpointsWithin = [&](double from, double to) {',
            '        std::vector<double> times;',
            ...(model.schedules.length ? [
                '        for (const auto& schedule : parameterSchedules) {',
                '            for (std::size_t index = 0; index < schedule.count; ++index) {',
                '                if (schedule.times[index] > from && schedule.times[index] < to) times.push_back(schedule.times[index]);',
                '            }',
                '        }'
            ] : []),
            '        std::sort(times.begin(), times.end());',
            '        const double gap = std::max(1e-9 * (to - from), 1e3 * std::numeric_limits<double>::epsilon() * std::max(std::abs(from), std::abs(to)));',
            '        std::vector<double> kept;',
            '        for (const double time : times) {',
            '            if (time - from <= gap || to - time <= gap) continue;',
            '            if (!kept.empty() && time - kept.back() <= gap) continue;',
            '            kept.push_back(time);',
            '        }',
            '        return kept;',
            '    };'
        ] : []),
        ...(programs ? cppAdvanceProgramsLambda(model, providerInfo) : []),
        // Beside algebraic states the programs are advanced from the states with them found and kept (advanceProgramsAfter).
        ...(programs && instant ? cppInstantAcceptedLines('    ', projectsAtAcceptedSteps(model, meta.method, massMatrix), true) : []),
        programs && bdf ? '    bool programMemoryTicked = false;' : null,
        ...(corners ? cppCornersAtEndsLines() : []),
        '    const auto steps = static_cast<std::size_t>(std::ceil(targetTime / globalTimeStep - 1e-9));',
        '    for (std::size_t step = 0; step < steps; ++step) {',
        '        const double currentTime = step * globalTimeStep;',
        programs ? '        const std::vector<double> snapshot = globalState;' : null,
        // Beside algebraic states, the run's first reading reads the conditions from the start's solve as it is.
        ...(located && instant ? ['        if (!switching.established) switchingReadsAsGiven = true;'] : []),
        located && !withResets ? '        switching.beginGlobalStep(currentTime, globalState);' : null,
        ...(located && instant && !withResets ? ['        switchingReadsAsGiven = false;'] : []),
        // With resets: read without firing at the run's start; otherwise those an Update or a schedule made true fire at this instant.
        ...(withResets ? [
            '        {',
            '            const bool firstReading = !switching.established;',
            '            switching.beginGlobalStep(currentTime, globalState);',
            ...(instant ? ['            switchingReadsAsGiven = false;'] : []),
            '            resetsThisGlobalStep = 0;',
            ...(hasWholeCrossings(meta.switching) ? [
                '            if (firstReading) {',
                '                resets.establish(currentTime, globalState);',
                '                resyncCrossings(currentTime, globalState);',
                '            } else {',
                '                applyWholeResets(currentTime, globalState);',
                '            }'
            ] : [
                '            if (firstReading) resets.establish(currentTime, globalState);',
                '            else applyWholeResets(currentTime, globalState);'
            ]),
            '        }'
        ] : []),
        ...programEventLines,
        corners ? '        cornersAtEnds(currentTime, std::min(targetTime, (step + 1) * globalTimeStep));' : null,
        adaptive
            ? ['        const double endTime = std::min(targetTime, (step + 1) * globalTimeStep);',
                `        konjugate::integrators::${meta.method === 'tsit5' ? 'tsit5' : 'dormandPrince54'}GlobalStep${withEvents}(currentTime, endTime, globalState, integrated, errorGroups, tolerance,`,
                `            fixedSteps ? std::vector<double>{} : breakpointsWithin(currentTime, endTime), {}, fixedSteps, controller, stiffness, statistics,${eventsArgument}`,
                '            evaluateAdaptive, [](double, const std::vector<double>&) {});'].join('\n')
            : bdf
            ? ['        const double endTime = std::min(targetTime, (step + 1) * globalTimeStep);',
                '        // The table starts again at order 1 where a schedule turns a corner at this very instant, as the engine starts it.',
                '        const auto around = breakpointsWithin(currentTime - globalTimeStep, currentTime + globalTimeStep);',
                '        const bool restart = std::any_of(around.begin(), around.end(), [&](double time) {',
                '            return std::abs(time - currentTime) <= std::max(1e-9 * globalTimeStep, 1e3 * std::numeric_limits<double>::epsilon() * std::abs(currentTime));',
                `        })${located ? ' || switching.latches != bdfLatches' : ''}${programs ? ' || programMemoryTicked' : ''};`,
                programs ? '        programMemoryTicked = false;' : null,
                `        konjugate::integrators::bdfGlobalStep${withEvents}(currentTime, endTime, globalState, system, tolerance, breakpointsWithin(currentTime, endTime), {}, restart,`,
                `            history, statistics,${eventsArgument} evaluateAdaptive, [](double, const std::vector<double>&) {});`,
                ...(located ? ['        bdfLatches = switching.latches;'] : [])].filter((line) => line !== null).join('\n')
            : stiff
            ? ['        const double endTime = std::min(targetTime, (step + 1) * globalTimeStep);',
                `        konjugate::integrators::${meta.method === 'rodas5p' ? 'rodas5p' : 'rodas4'}GlobalStep${withEvents}(currentTime, endTime, globalState, system, tolerance,`,
                `            fixedSteps ? std::vector<double>{} : breakpointsWithin(currentTime, endTime), {}, fixedSteps, readsTime, controller, statistics,${eventsArgument}`,
                '            evaluateAdaptive, [](double, const std::vector<double>&) {});'].join('\n')
            : instant
                // Algebraic states are kept after every internal step: the global step taken as its internal steps one at a time, the same
                // arithmetic in the same order, as the engine takes it.
                ? ['        {',
                    '            const double internal = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
                    '            for (std::size_t internalStep = 0; internalStep < stepsPerGlobalStep; ++internalStep) {',
                    '                const double start = currentTime + static_cast<double>(internalStep) * internal;',
                    '                const auto evaluateInternal = [&](std::size_t, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
                    '                    evaluateStage(internalStep, stage, time, states, rates);',
                    '                };',
                    `                ${rungeKutta4Call('start', 'internal', '1', 'evaluateInternal')}`,
                    '                const double end = internalStep + 1 == stepsPerGlobalStep ? (step + 1) * globalTimeStep : currentTime + static_cast<double>(internalStep + 1) * internal;',
                    `                ${programs ? 'instantStepAccepted' : 'instantAccepted'}(end, internal, globalState);`,
                    '            }',
                    '        }'].join('\n')
            : programs
                // A program that remembers is advanced after every internal step: the global step taken as its internal steps one at a
                // time, the same arithmetic in the same order, as the engine takes it.
                ? ['        if (programsAdvanceEachStep) {',
                    '            const double internal = globalTimeStep / static_cast<double>(stepsPerGlobalStep);',
                    '            for (std::size_t internalStep = 0; internalStep < stepsPerGlobalStep; ++internalStep) {',
                    '                const double start = currentTime + static_cast<double>(internalStep) * internal;',
                    '                const auto evaluateInternal = [&](std::size_t, std::size_t stage, double time, const std::vector<double>& states, std::vector<double>& rates) {',
                    '                    evaluateStage(internalStep, stage, time, states, rates);',
                    '                };',
                    `                ${rungeKutta4Call('start', 'internal', '1', 'evaluateInternal')}`,
                    '                const double end = internalStep + 1 == stepsPerGlobalStep ? (step + 1) * globalTimeStep : currentTime + static_cast<double>(internalStep + 1) * internal;',
                    '                advancePrograms(end, internal, globalState);',
                    '            }',
                    '        } else {',
                    `            ${rungeKutta4Call('currentTime', 'globalTimeStep', 'stepsPerGlobalStep', 'evaluateStage')}`,
                    '        }'].join('\n')
                : `        ${rungeKutta4Call('currentTime', 'globalTimeStep', 'stepsPerGlobalStep', 'evaluateStage')}`,
        withResets ? '        if (switching.chattering && resetsThisGlobalStep) throw std::runtime_error("Resets fired without end within the global step ending at " + std::to_string((step + 1) * globalTimeStep) + " s: the model asks for infinitely many resets in a finite time. Give it a way to come to rest.");' : null,
        ...(instant ? cppInstantStepEndLines(model, providerInfo, true) : cppWholeModelUpdateLines(model, providerInfo)),
        ...(programs ? cppProgramStepEndLines(model, providerInfo, bdf) : []),
        '        if ((step + 1) % outputEveryStep == 0) writeRow((step + 1) * globalTimeStep);',
        '    }'
    ].filter((line) => line !== null);
}

function generateCpp(model, providers, meta, document) {
    // collectProviders already rejects any node-level computational provider before this function
    // is ever reached (there is no C++ equivalent in the engine), so every entry here is an
    // ordinary single-output relationship/source-term provider.
    let providerIndex = 0;
    const providerInfo = new Map();
    const providerBlocks = providers.map((provider) => {
        const namespaceName = `provider${providerIndex}`;
        providerIndex += 1;
        providerInfo.set(provider, { namespaceName, instanceVariable: `${namespaceName}Instance${provider.patternLoop ? 's' : ''}`, index: providerIndex - 1 });
        const source = provider.program
            ? provider.implementation.source.replace(/^#include\s*<konjugate\/sdk\/v2\/program\.hpp>\s*\n/m, '') : stripLeadingCppInclude(provider.implementation.source);
        const tables = arrayProgramTableLines(provider, 'cpp');
        return `namespace ${namespaceName} {\n${source}\n}\n${tables.length ? `\n${tables.join('\n')}\n` : ''}`;
    });

    shareProgramInstances(model, providerInfo);
    const isMpi = meta.parallelism === 'mpi';
    const nodeCount = model.nodePlans.length;
    const nodeLambdas = cppNodeIntegratorLambdas(model, providerInfo);
    const nodeIntegratorList = model.nodePlans.map((_plan, nodeIndex) => `integrateNode${nodeIndex}`).join(', ');
    // With a relationship's crossing, the states before the step's resets are gathered as the states are (each rank's share is its nodes').
    const dispatchLines = [...cppDispatchLines(meta.parallelism), ...(isMpi && hasRelationshipCrossings(model)
        ? ['        MPI_Allgatherv(MPI_IN_PLACE, 0, MPI_DATATYPE_NULL, resetBeforeState.data(), recvCounts.data(), displacements.data(), MPI_DOUBLE, MPI_COMM_WORLD);'] : [])];

    const providerDeclarations = providers.map((provider) => {
        const info = providerInfo.get(provider);
        if (provider.patternLoop) {
            return [`    std::vector<ProgramInstance> ${info.instanceVariable}(${provider.patternLoop.arrayPlan.activeCount});`,
                `    for (auto& instance : ${info.instanceVariable}) instance.program = ${info.namespaceName}::createProgram();`].join('\n');
        }
        if (provider.program) return `    ProgramInstance ${info.instanceVariable};\n    ${info.instanceVariable}.program = ${info.namespaceName}::createProgram();`;
        return `    auto ${info.instanceVariable} = ${info.namespaceName}::createRelationshipProvider();\n    ${info.instanceVariable}->initialize({});`;
    }).join('\n');

    const includes = [
        '#include <algorithm>',
        '#include <cmath>',
        '#include <cstddef>',
        providers.some((provider) => provider.program) || model.instant ? '#include <cstring>' : '',
        '#include <fstream>',
        '#include <functional>',
        '#include <iomanip>',
        '#include <iostream>',
        '#include <limits>',
        meta.parallelism === 'mpi' ? '#include <mpi.h>' : '',
        '#include <memory>',
        providers.length ? '#include <span>' : '',
        '#include <stdexcept>',
        '#include <string>',
        '#include <string_view>',
        meta.parallelism === 'stdThread' ? '#include <thread>' : '',
        '#include <vector>',
        hasResets(model) ? cppNoinlineDefinition : ''
    ].filter(Boolean).join('\n');

    const header = `// Generated by Konjugate's "Export simulation code" feature from "${document.metadata?.projectName ?? 'this project'}".\n`
        + ownershipNotice(document, '// ')
        + `// Reproduces one ${meta.method === 'nodeByNode' ? 'Explicit Euler' : integrationMethod(meta.method).name} run of the model as it was when exported. See docs/codeExport.md\n`
        + `// for exactly what is (and is not) reproduced.\n//\n`
        + `${runInstructions('cpp', meta, '// ')}\n//\n${stateIndexComment(model, '// ')}\n`;

    const escapedHeader = csvHeader(model).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

    const outputSetupLines = isMpi ? [
        '    std::ofstream output;',
        '    if (worldRank == 0) {',
        '        output.open(outputPath);',
        '        output << std::setprecision(15);',
        `        output << "${escapedHeader}\\n";`,
        '    }',
        '    const auto writeRow = [&](double time) {',
        '        if (worldRank != 0) return;',
        '        output << time;',
        '        for (double value : globalState) output << \',\' << value;',
        '        output << \'\\n\';',
        '    };'
    ] : [
        '    std::ofstream output(outputPath);',
        '    output << std::setprecision(15);',
        `    output << "${escapedHeader}\\n";`,
        '    const auto writeRow = [&](double time) {',
        '        output << time;',
        '        for (double value : globalState) output << \',\' << value;',
        '        output << \'\\n\';',
        '    };'
    ];

    const source = [
        header,
        includes,
        '',
        providers.some((provider) => !provider.program) ? `${cppSdkNamespace}\n` : '',
        // The program SDK (version 2) as it is, for the programs in the current format.
        providers.some((provider) => provider.program) ? `${programSdkCpp.replace(/^#pragma once\n/m, '')}\n\n${programRuntimeCpp}` : '',
        providerBlocks.join('\n'),
        cppScheduleLines(model),
        // Every method's step vectors, which each method's header includes (stepScratch.hpp).
        meta.method === 'rungeKutta4' || isExplicitPair(meta.method) || isRosenbrock(meta.method) || meta.method === 'bdf' || switchingCount(meta.switching) > 0
            ? `${stepScratchCpp.replace(/^#pragma once\n/m, '')}\n` : null,
        meta.method === 'rungeKutta4' ? `${rungeKutta4Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : null,
        isExplicitPair(meta.method) ? `${dormandPrince54Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : null,
        // Tsit5 builds on Dormand–Prince 5(4)'s header, pasted just above.
        meta.method === 'tsit5' ? `${tsit5Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "dormandPrince54\.hpp"\n/m, '')}\n` : null,
        // Stiff: Konjugate's own linear algebra, then the method, which includes it.
        // The stiff methods: Konjugate's own linear algebra and their shared machinery, then the method, each less its own includes.
        isRosenbrock(meta.method) || meta.method === 'bdf' || model.instant || hasUpdateRings(model) ? `${linearSolveCpp.replace(/^#pragma once\n/m, '')}\n` : null,
        isRosenbrock(meta.method) || meta.method === 'bdf' ? `${stiffSystemCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n` : null,
        isRosenbrock(meta.method) ? `${rodas4Cpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, '')}\n` : null,
        // Rodas5P builds on Rodas4's header, pasted just above.
        meta.method === 'rodas5p' ? `${rodas5pCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "rodas4\.hpp"\n/m, '')}\n` : null,
        meta.method === 'bdf' ? `${bdfCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '').replace(/^#include "stiffSystem\.hpp"\n/m, '')}\n` : null,
        switchingCount(meta.switching) > 0 ? `${eventsCpp.replace(/^#pragma once\n/m, '').replace(/^#include "stepScratch\.hpp"\n/m, '')}\n` : null,
        hasResets(model) ? `${resetsCpp.replace(/^#pragma once\n/m, '')}\n` : null,
        hasWholeResets(meta.switching) || (model.instant && meta.massMatrix && switchingCount(meta.switching) > 0) ? resettingEventsCpp : null,
        // The instant system's Newton block (instantSolve.hpp), the blocks as it solves them, and the hook that keeps them at accepted steps.
        model.instant || hasUpdateRings(model) ? `${instantSolveCpp.replace(/^#pragma once\n/m, '').replace(/^#include "linearSolve\.hpp"\n/m, '')}\n` : null,
        hasUpdateRings(model) ? `${cppUpdateRingSolver}\n` : null,
        model.instant ? cppInstantBlockView : null,
        model.instant?.reduction ? cppDerivedProjection : null,
        model.instant && meta.method !== 'nodeByNode' && meta.method !== 'rungeKutta4' ? cppInstantStepEvents : null,
        'int main(int argc, char** argv) {',
        isMpi ? '    MPI_Init(&argc, &argv);' : null,
        `    double targetTime = ${doubleLiteral(meta.defaultTargetTime)};`,
        '    std::string outputPath = "results.csv";',
        '    for (int index = 1; index < argc; ++index) {',
        '        const std::string argument = argv[index];',
        '        if (argument == "--target-time" && index + 1 < argc) targetTime = std::stod(argv[++index]);',
        '        else if (argument == "--output" && index + 1 < argc) outputPath = argv[++index];',
        '    }',
        `    constexpr double globalTimeStep = ${doubleLiteral(meta.globalTimeStep)};`,
        `    constexpr double outputInterval = ${doubleLiteral(meta.outputInterval)};`,
        '    const std::size_t outputEveryStep = static_cast<std::size_t>(outputInterval / globalTimeStep + 0.5);',
        `    constexpr int nodeCount = ${nodeCount};`,
        isMpi ? mpiSetupLines(model) : null,
        providerDeclarations,
        `    std::vector<double> globalState = { ${initialStateLiterals(model)} };`,
        ...(model.instant ? cppInstantLines(model, meta.instant, { rejects: isExplicitPair(meta.method) || isRosenbrock(meta.method) || meta.method === 'bdf', emit: (node, texts) => emitExpression(node, texts, cppOperators), doubleLiteral, programs: instantProgramEmitter(model, providerInfo, 'cpp') }) : []),
        ...(model.instant?.reduction ? cppDerivedLines(model, { emit: (node, texts) => emitExpression(node, texts, cppRuntimePowerOperators) }) : []),
        ...cppProgramStartAndInstant(model, providerInfo),
        cppSettleLines(model, providerInfo),
        ...[cppFittedStartLines(model)].filter(Boolean),
        // The algebraic states found at the start, from the states there (the start's damped search), and kept there.
        // Index reduction (stage 7): a start on the derived conditions first, through its states marked starts near, or refused.
        model.instant?.reduction ? '    instantProjectStart(0.0, globalState);' : null,
        model.instant ? '    instantAccept(konjugate::integrators::InstantSolve::start, 0.0, globalState, true);' : null,
        outputSetupLines.join('\n'),
        '    writeRow(0);',
        ...(meta.method !== 'nodeByNode' ? cppWholeModelLoopLines(model, providers, providerInfo, meta) : [
            ...cppResetDeclarations(model),
            '    const auto steps = static_cast<std::size_t>(std::ceil(targetTime / globalTimeStep - 1e-9));',
            '    for (std::size_t step = 0; step < steps; ++step) {',
            ...cppResetBoundaryLines(model),
            '        const std::vector<double> snapshot = globalState;',
            '        const double currentTime = step * globalTimeStep;',
            nodeLambdas.split('\n').map((line) => `    ${line}`).join('\n'),
            `        std::vector<std::function<void()>> nodeIntegrators = { ${nodeIntegratorList} };`,
            dispatchLines.join('\n'),
            ...cppResetEndLines(model),
            // Beside algebraic states: found and kept from the states the step reached, then the Updates, then found again (afterGlobalStep).
            ...(model.instant ? cppInstantStepEndLines(model, providerInfo, true, model.oncePerStep ? [cppOncePerStepLines(model)] : [])
                : model.oncePerStep ? [cppOncePerStepLines(model)] : []),
            ...cppProgramStepEndLines(model, providerInfo),
            '        if ((step + 1) % outputEveryStep == 0) writeRow((step + 1) * globalTimeStep);',
            '    }'
        ]),
        isMpi ? '    if (worldRank == 0) std::cerr << "Wrote " << outputPath << "\\n";' : '    std::cerr << "Wrote " << outputPath << "\\n";',
        isMpi ? '    MPI_Finalize();' : null,
        '    return 0;',
        '}',
        ''
    ].filter((line) => line !== null).join('\n');
    return withAsInterpretedDefinition(source, includes, meta.rounding);
}

export const cppSdkNamespace = `namespace konjugate::sdk::v1 {

struct ScalarPort { std::string key; std::string name; std::string unit; };
struct RelationshipDescription { std::string providerId; std::string name; std::vector<ScalarPort> inputs; ScalarPort output; };
struct InitializationContext { std::uint64_t instanceId = 0; };

class InputView {
public:
    InputView(std::span<const double> values, std::span<const std::string_view> keys) noexcept : values_(values), keys_(keys) {}
    [[nodiscard]] std::size_t size() const noexcept { return values_.size(); }
    [[nodiscard]] double at(std::size_t index) const {
        if (index >= values_.size()) throw std::out_of_range("Relationship-provider input index is out of range.");
        return values_[index];
    }
    [[nodiscard]] double at(std::string_view key) const {
        for (std::size_t index = 0; index < keys_.size(); ++index) if (keys_[index] == key) return values_[index];
        throw std::out_of_range("Unknown relationship-provider input key.");
    }
private:
    std::span<const double> values_;
    std::span<const std::string_view> keys_;
};

struct EvaluationContext { double simulationTime = 0; double stepSize = 0; InputView inputs; };

class OutputCollector {
public:
    void addGradient(double value) noexcept { gradient_ += value; }
    [[nodiscard]] double gradient() const noexcept { return gradient_; }
private:
    double gradient_ = 0;
};

class RelationshipProvider {
public:
    virtual ~RelationshipProvider() = default;
    [[nodiscard]] virtual RelationshipDescription describe() const = 0;
    virtual void initialize(const InitializationContext&) {}
    virtual void evaluate(const EvaluationContext&, OutputCollector&) = 0;
    virtual void shutdown() noexcept {}
};

} // namespace konjugate::sdk::v1

std::unique_ptr<konjugate::sdk::v1::RelationshipProvider> createRelationshipProvider();
`;

// The node half of the SDK (a node's own program in the older format, engine/include/konjugate/relationshipProvider.hpp), after
// cppSdkNamespace, which it builds on: written only into an FMU with such a node, so every other export's source stays as it was.
export const cppSdkNodeNamespace = `namespace konjugate::sdk::v1 {

struct NodeProviderDescription { std::string providerId; std::string name; std::vector<ScalarPort> inputs; std::vector<ScalarPort> outputs; };

class NodeOutputCollector {
public:
    void addGradient(std::string_view key, double value) {
        for (auto& output : gradients_) {
            if (output.first == key) { output.second += value; return; }
        }
        gradients_.emplace_back(std::string(key), value);
    }
    [[nodiscard]] const std::vector<std::pair<std::string, double>>& gradients() const noexcept { return gradients_; }
private:
    std::vector<std::pair<std::string, double>> gradients_;
};

class NodeProvider {
public:
    virtual ~NodeProvider() = default;
    [[nodiscard]] virtual NodeProviderDescription describe() const = 0;
    virtual void initialize(const InitializationContext&) {}
    virtual void evaluate(const EvaluationContext&, NodeOutputCollector&) = 0;
    virtual bool initialOutputs(const EvaluationContext&, NodeOutputCollector&) { return false; }
    [[nodiscard]] virtual std::vector<std::byte> checkpoint() const = 0;
    virtual void restore(std::span<const std::byte>) = 0;
    virtual void shutdown() noexcept {}
};

} // namespace konjugate::sdk::v1

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider();
`;

// ---- Python ----

function pythonSymbolsDict(symbols) {
    return `{${Array.from(symbols, ([key, value]) => `"${key}": ${symbolText(value, 'python')}`).join(', ')}}`;
}

function emitPythonRegularContribution(contribution) {
    const expression = emitExpression(compileExpressionNode(contribution.mathJson), symbolTexts(contribution.symbols, 'python'), pythonOperators);
    return [
        ...commentLines(contribution.symbols, '        ', '#'),
        `        contribution_value = ${expression}`,
        contribution.negate ? '        contribution_value = -contribution_value' : '',
        '        if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")',
        `        derivative[${contribution.outputLocalIndex}] += contribution_value`
    ].filter(Boolean).join('\n');
}

// A version 2 program's call in Python, as cppProgramCall's.
function pythonProgramCall(task, info, timeName, valueName, rate) {
    const { values, output } = programCall(task, task.program, 'python', task.outputUnit, rate);
    return [
        `        ${valueName} = float(${task.instance ?? info.instanceVariable}.evaluate(${timeName}, [${values.join(', ')}]))`,
        output ? `        ${valueName} = ${valueName} * ${output.scale} + ${output.offset}` : ''
    ].filter(Boolean);
}

function emitPythonProviderContribution(contribution, info) {
    if (contribution.program) {
        return [
            ...commentLines(contribution.symbols, '        ', '#'),
            ...pythonProgramCall(contribution, info, 'step_time', 'contribution_value', true),
            contribution.negate ? '        contribution_value = -contribution_value' : '',
            '        if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")',
            `        derivative[${contribution.outputLocalIndex}] += contribution_value`
        ].filter(Boolean).join('\n');
    }
    return [
        ...commentLines(contribution.symbols, '        ', '#'),
        '        outputs = OutputCollector()',
        `        ${info.instanceVariable}.evaluate(EvaluationContext(step_time, node_time_step), InputView(${pythonSymbolsDict(contribution.symbols)}), outputs)`,
        '        contribution_value = outputs.gradient',
        contribution.negate ? '        contribution_value = -contribution_value' : '',
        '        if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")',
        `        derivative[${contribution.outputLocalIndex}] += contribution_value`
    ].filter(Boolean).join('\n');
}

// A node's Update terms in Python, each ring of them solved at once written as one block, as cppAlgebraicTaskLines.
function pythonAlgebraicTaskLines(plan, providerInfo) {
    const blocks = [];
    for (let index = 0; index < plan.algebraic.length;) {
        const task = plan.algebraic[index];
        if (task.updateRing) {
            blocks.push(emitPythonUpdateRing(task.updateRing));
            index += task.updateRing.tasks.length;
        } else {
            blocks.push(emitPythonAlgebraicTask(task, providerInfo.get(task)));
            index += 1;
        }
    }
    return blocks.join('\n');
}

// A ring solved at once in Python, as emitCppUpdateRing.
function emitPythonUpdateRing(ring) {
    const names = ringNames(ring);
    return [
        `        # Updates solved at once (numerics.settleRings "solve"): ${names}, found together by Newton as the engine finds them.`,
        '        def ring_put(at):',
        ...ring.states.map((local, index) => `            state[${local}] = at[${index}]`),
        '        def ring_evaluate(step):',
        ...ring.tasks.flatMap((task, step) => [
            `            ${step === 0 ? 'if' : 'elif'} step == ${step}:`,
            ...commentLines(task.symbols, '                ', '#'),
            `                ring_value = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'python'), pythonOperators)}`
        ]),
        '            else:',
        '                ring_value = 0.0',
        '            if not math.isfinite(ring_value): raise RuntimeError("An algebraic source term produced a non-finite value.")',
        '            return ring_value',
        `        ring_base = [0.0] * ${ring.states.length}`,
        `        ring_values = [${ring.states.map((local, index) => `ring_base[${index}] + (state[${local}] - ring_base[${index}])`).join(', ')}]`,
        `        ring_converged, ring_singular = solve_update_ring(ring_base, ring_values, [${ring.columns.join(', ')}], [${ring.readers.map((list) => `[${list.join(', ')}]`).join(', ')}], ${ring.limit}, ring_put, ring_evaluate)`,
        `        update_ring_not_settled("${pythonStringContents(names)}", "${pythonStringContents(names)}", ring_converged, ring_singular)`
    ].join('\n');
}

function emitPythonAlgebraicTask(task, info) {
    const lines = [...commentLines(task.symbols, '        ', '#')];
    if (task.program) {
        lines.push(...pythonProgramCall(task, info, 'algebraic_time', 'algebraic_value', false));
    } else if (task.implementation) {
        lines.push(
            '        outputs = OutputCollector()',
            `        ${info.instanceVariable}.evaluate(EvaluationContext(algebraic_time, node_time_step), InputView(${pythonSymbolsDict(task.symbols)}), outputs)`,
            '        algebraic_value = outputs.gradient'
        );
    } else {
        lines.push(`        algebraic_value = ${emitExpression(compileExpressionNode(task.mathJson), symbolTexts(task.symbols, 'python'), pythonOperators)}`);
    }
    lines.push( // i18n-ignore: generated code, which stays English
        '        if not math.isfinite(algebraic_value): raise RuntimeError("An algebraic source term produced a non-finite value.")',
        `        state[${task.outputLocalIndex}] = algebraic_value`
    );
    return lines.join('\n');
}

// Mirrors cppSettleLines: algebraic states computed once from the initial states before step 0.
function pythonSettleLines(model, providerInfo) {
    const blocks = model.nodePlans.filter((plan) => plan.algebraic.length).map((plan) => {
        const seed = plan.node.states.map((state) => `global_state[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const commitLines = plan.node.states.map((state, index) => (
            `    global_state[${model.stateRecord.get(state.id).globalIndex}] = state[${index}]`
        )).join('\n');
        const tasks = pythonAlgebraicTaskLines(plan, providerInfo).split('\n').map((line) => line.replace(/^    /, '')).join('\n');
        return [
            `    # Settle algebraic states: ${plan.node.name}`,
            '    snapshot = global_state',
            `    state = [${seed}]`,
            `    node_time_step = global_time_step / ${plan.substeps}`,
            '    algebraic_time = 0.0',
            tasks,
            commitLines
        ].join('\n');
    });
    return blocks.join('\n');
}

function emitPythonNodeProvider(nodeProvider, info) {
    // setsValue outputs are written after every contribution has been evaluated, as the engine
    // does, so no contribution in this substep sees them early.
    const outputLines = nodeProvider.outputs.map((output) => (output.setsValue
        ? `        pending_algebraic.append((${output.localIndex}, node_outputs.gradients.get("${output.key}", 0.0)))`
        : `        derivative[${output.localIndex}] += node_outputs.gradients.get("${output.key}", 0.0)`
    ));
    return [
        ...commentLines(nodeProvider.symbols, '        ', '#'),
        '        node_outputs = NodeOutputCollector()',
        `        ${info.instanceVariable}.evaluate(EvaluationContext(step_time, node_time_step), InputView(${pythonSymbolsDict(nodeProvider.symbols)}), node_outputs)`,
        ...outputLines
    ].join('\n');
}

// Only used for parallelism 'mpi': wraps a node's block in a guard so each rank executes only the
// nodes in its own contiguous block (see mpiSetupLines's C++ counterpart / nodeStateOffsetLiterals
// for why a contiguous-by-node-order partition is what makes the later single comm.allgather()
// sufficient to reconcile the full state list).
// The same in Python, inside run() before its loop.
function emitPatternMemberCheckPython(arrayPlan, arrayIndex, offsetExpr, stateNames, indent) {
    const defName = 'name' in arrayPlan.rawDefinition ? `"${pythonStringContents(arrayPlan.rawDefinition.name)}"` : null;
    const memberNameExpr = arrayPlan.perMemberNames
        ? `arr_${arrayIndex}_names[_pair[2]]`
        : defName ?? (arrayPlan.pattern === 'pairs'
            ? `f"${pythonStringContents(arrayPlan.name)} {_pair[2] + 1}"`
            : `f"${pythonStringContents(arrayPlan.name)} {_pair[0] + 1}\\u2013{_pair[1] + 1}"`);
    return [
        `${indent}if resets.endless and ${offsetExpr} <= resets.culprit < ${offsetExpr} + len(arr_${arrayIndex}_pairs) * ${stateNames.length}:`,
        `${indent}    _off = resets.culprit - ${offsetExpr}`,
        `${indent}    _pair = arr_${arrayIndex}_pairs[_off // ${stateNames.length}]`,
        `${indent}    _slot = _off % ${stateNames.length}`,
        `${indent}    _member_title = ${memberNameExpr}`,
        ...stateNames.flatMap((stateName, si) => [
            `${indent}    if _slot == ${si}:`,
            `${indent}        raise RuntimeError(f"Resets set each other without end at {reset_time} s: {_member_title}'s reset of ${pythonStringContents(stateName)} fired 100 times without time passing. A reset's new value must not make its own condition become true again.")`
        ]),
        `${indent}if resets.not_finite and ${offsetExpr} <= resets.culprit < ${offsetExpr} + len(arr_${arrayIndex}_pairs) * ${stateNames.length}:`,
        `${indent}    _off = resets.culprit - ${offsetExpr}`,
        `${indent}    _pair = arr_${arrayIndex}_pairs[_off // ${stateNames.length}]`,
        `${indent}    _slot = _off % ${stateNames.length}`,
        `${indent}    _member_title = ${memberNameExpr}`,
        ...stateNames.flatMap((stateName, si) => [
            `${indent}    if _slot == ${si}:`,
            `${indent}        raise RuntimeError(f"{_member_title}'s reset of ${pythonStringContents(stateName)} gave a value that is not a finite number at {reset_time} s, so the run stopped there.")`
        ])
    ];
}

function pythonResetDeclarations(model) {
    const lines = (model.patternArrays ?? []).length ? patternArraySetupLines(model, null, 'python', '    ', {
        needsPairsFn: (arr) => arr.resets.length > 0, doubleLiteral, pythonStringContents
    }) : [];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        const count = plan.resets.length;
        lines.push(
            `    # Node ${plan.node.name}'s resets: each condition (1 while it holds) and new value, from the node's states just before the instant.`,
            `    def reset_conditions_${nodeIndex}(reset_time, state):`,
            `        return [${plan.resets.map((reset) => `1 if ${emitExpression(compileExpressionNode(reset.condition), symbolTexts(reset.symbols, 'python'), pythonOperators)} else 0`).join(', ')}]`,
            '',
            `    def reset_values_${nodeIndex}(reset_time, state, firing):`,
            `        next_values = [0.0] * ${count}`,
            ...plan.resets.flatMap((reset, index) => [
                `        if firing[${index}]:`,
                `            next_values[${index}] = ${emitExpression(compileExpressionNode(reset.value), symbolTexts(reset.symbols, 'python'), pythonOperators)}`
            ]),
            '        return next_values',
            '',
            ...(planHasCrossings(plan) ? [
                `    def reset_sides_${nodeIndex}(reset_time, state):`,
                `        sides = [0] * ${count}`,
                ...plan.resets.flatMap((reset, index) => (reset.crossing ? [`        sides[${index}] = crossing_side(${emitExpression(compileExpressionNode(reset.crossing.left), symbolTexts(reset.symbols, 'python'), pythonOperators)} - ${emitExpression(compileExpressionNode(reset.crossing.right), symbolTexts(reset.symbols, 'python'), pythonOperators)})`] : [])),
                '        return sides',
                ''
            ] : []),
            `    def apply_resets_${nodeIndex}(reset_time, state, held${planHasCrossings(plan) ? ', sides=None' : ''}):`,
            `        resets = Resets(reset_conditions_${nodeIndex}, reset_values_${nodeIndex}, [${plan.resets.map((reset) => reset.stateLocalIndex).join(', ')}], [${plan.resets.map((reset) => (reset.crosses ? 1 : 0)).join(', ')}], [${plan.resets.map((reset) => (reset.adds ? 1 : 0)).join(', ')}]${pythonCrossingArgument(plan.resets)})`,
            '        resets.held = list(held)',
            ...(planHasCrossings(plan) ? [
                '        if sides is not None:',
                `            sides_now = reset_sides_${nodeIndex}(reset_time, state)`,
                ...plan.resets.flatMap((reset, index) => (reset.crossing ? [`            resets.crossed[${index}] = 1 if crossing_fires(${reset.crossing.direction}, sides[${index}], sides_now[${index}]) else 0`] : []))
            ] : []),
            '        changed = resets.apply(reset_time, state, lambda _time, _values: None)',
            '        held[:] = resets.held',
            ...(planHasCrossings(plan) ? ['        if sides is not None:', `            sides[:] = reset_sides_${nodeIndex}(reset_time, state) if changed else sides_now`] : []),
            ...plan.resets.flatMap((reset, index) => [
                `        if resets.endless and resets.culprit == ${index}:`,
                `            raise RuntimeError(${resetMessages(reset).endless('reset_time', 'python')})`,
                `        if resets.not_finite and resets.culprit == ${index}:`,
                `            raise RuntimeError(${resetMessages(reset).notFinite('reset_time', 'python')})`
            ]),
            '        return changed',
            '',
            `    reset_held_${nodeIndex} = []`
        );
    });
    if (hasRelationshipResets(model)) lines.push('    relationship_reset_held = []');
    if (hasRelationshipCrossings(model)) lines.push('    relationship_reset_sides = []', `    reset_before_state = [0.0] * ${model.globalStateCount}`);
    if (hasResets(model)) lines.push('    resets_established = False');
    lines.push(...pythonGlobalResetLines(model));
    return lines;
}

// The same as cppGlobalResetLines, in Python.
function pythonGlobalResetLines(model) {
    if (!hasRelationshipResets(model)) return [];
    const places = [];
    model.nodePlans.forEach((plan, nodeIndex) => (plan.resets ?? []).forEach((reset) => places.push({ plan, nodeIndex, reset })));
    const relationshipOffset = places.length;
    model.relationshipResets.forEach((reset) => places.push({ reset, relationship: true }));
    const patArrays = (model.patternArrays ?? []).map((arr, ai) => ({ arr, ai })).filter(({ arr }) => arr.resets.length > 0);
    let patTotalResets = 0;
    let patTotalSides = model.relationshipResets.length;
    const patMeta = patArrays.map(({ arr, ai }) => {
        const resetOffset = relationshipOffset + model.relationshipResets.length + patTotalResets;
        const sideOffset = patTotalSides;
        const slotCount = arr.resets.length;
        const memberResetCount = arr.activeCount * slotCount;
        patTotalResets += memberResetCount;
        if (arr.resets.some((r) => r.crossing)) patTotalSides += memberResetCount;
        return { arr, ai, resetOffset, sideOffset, slotCount };
    });
    const totalCount = places.length + patTotalResets;
    const totalRelResetCount = model.relationshipResets.length + patTotalResets;
    const nodeRanges = [];
    let offset = 0;
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        nodeRanges.push({ nodeIndex, offset, count: plan.resets.length, list: nodeStateList(model, plan, 'at') });
        offset += plan.resets.length;
    });
    const texts = (reset) => symbolTexts(reset.symbols, 'python');
    const globalIndex = (place) => (place.relationship ? place.reset.globalIndex : model.stateRecord.get(place.plan.node.states[place.reset.stateLocalIndex].id).globalIndex);
    const crossings = hasRelationshipCrossings(model);
    return [
        "    # The relationships' resets (docs/proposals/resetAtEvent.md, stage 3), applied with the nodes' to the whole vector at each global step's",
        "    # instant and end: a node's substeps cannot set another node's states, so a collision is set at the end of the global step it happened in.",
        ...(patMeta.length ? [
            `    global_reset_targets = [${places.map(globalIndex).join(', ')}]`,
            `    global_reset_crosses = [${places.map((place) => (place.reset.crosses ? 1 : 0)).join(', ')}]`,
            `    global_reset_adds = [${places.map((place) => (place.reset.adds ? 1 : 0)).join(', ')}]`,
            ...(crossings ? [`    global_reset_has_crossing = [${places.map((place) => (place.reset.crossing ? 1 : 0)).join(', ')}]`] : []),
            ...patMeta.flatMap(({ arr, ai }) => [
                `    for _pair in arr_${ai}_pairs:`,
                ...arr.resets.map((r) => `        global_reset_targets.append(arr_${ai}_s_${r.targetTableIndex}[${r.role === 'source' ? '_pair[0]' : '_pair[1]'}])`),
                `        global_reset_crosses.extend([${arr.resets.map((r) => (r.crosses ? 1 : 0)).join(', ')}])`,
                `        global_reset_adds.extend([${arr.resets.map((r) => (r.adds ? 1 : 0)).join(', ')}])`,
                ...(crossings ? [`        global_reset_has_crossing.extend([${arr.resets.map((r) => (r.crossing ? 1 : 0)).join(', ')}])`] : [])
            ])
        ] : []),
        '    def global_reset_held_of(reset_time, at):',
        '        snapshot = at',
        '        out = []',
        ...nodeRanges.map((range) => `        out += reset_conditions_${range.nodeIndex}(reset_time, [${range.list.join(', ')}])`),
        // A model with a relationship array (src/arrayLoops.mjs) adds each held condition on its own line, its members' as a loop.
        ...(model.relationshipResets.some((reset) => reset.arrayId != null)
            ? loopedLines(model.relationshipResets.map((reset) => ({ key: reset.arrayId, lines: [`        out.append(1 if ${emitExpression(compileExpressionNode(reset.condition), texts(reset), pythonOperators)} else 0)`] })), 'python')
            : (model.relationshipResets.length ? [`        out += [${model.relationshipResets.map((reset) => `1 if ${emitExpression(compileExpressionNode(reset.condition), texts(reset), pythonOperators)} else 0`).join(', ')}]`] : [])),
        ...patMeta.flatMap(({ arr, ai }) => [
            `        for _pair in arr_${ai}_pairs:`,
            ...arr.resets.map((r) => {
                const symTexts = patternSymbolTexts(r.symbols, 'python', { arrayIndex: ai, vector: 'at', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]', time: 'reset', doubleLiteral });
                return `            out.append(1 if ${emitExpression(compileExpressionNode(r.condition), symTexts, pythonOperators)} else 0)`; // i18n-ignore: written into the exported code
            })
        ]),
        '        return out',
        '',
        '    def global_reset_values_of(reset_time, at, firing):',
        '        snapshot = at',
        `        next_values = [0.0] * ${totalCount}`,
        ...nodeRanges.flatMap((range) => [
            `        only = firing[${range.offset}:${range.offset + range.count}]`,
            '        if any(only):',
            `            part = reset_values_${range.nodeIndex}(reset_time, [${range.list.join(', ')}], only)`,
            `            for index in range(${range.count}):`,
            '                if only[index]:',
            `                    next_values[${range.offset} + index] = part[index]`
        ]),
        ...loopedLines(model.relationshipResets.map((reset, index) => ({ key: reset.arrayId, lines: [
            `        if firing[${relationshipOffset + index}]:`,
            `            next_values[${relationshipOffset + index}] = ${emitExpression(compileExpressionNode(reset.value), texts(reset), pythonOperators)}`
        ] })), 'python'),
        ...patMeta.flatMap(({ arr, ai, resetOffset, slotCount }) => [
            `        for _m, _pair in enumerate(arr_${ai}_pairs):`,
            ...arr.resets.flatMap((r, si) => {
                const symTexts = patternSymbolTexts(r.symbols, 'python', { arrayIndex: ai, vector: 'at', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]', time: 'reset', doubleLiteral });
                return [
                    `            if firing[${resetOffset} + _m * ${slotCount} + ${si}]:`,
                    `                next_values[${resetOffset} + _m * ${slotCount} + ${si}] = ${emitExpression(compileExpressionNode(r.value), symTexts, pythonOperators)}`
                ];
            })
        ]),
        '        return next_values',
        '',
        ...(crossings ? [
            '    def relationship_sides_of(reset_time, at):',
            '        snapshot = at',
            `        sides = [0] * ${patTotalSides}`,
            ...loopedLines(model.relationshipResets.flatMap((reset, index) => (reset.crossing ? [{ key: reset.arrayId, lines: [`        sides[${index}] = crossing_side(${emitExpression(compileExpressionNode(reset.crossing.left), texts(reset), pythonOperators)} - ${emitExpression(compileExpressionNode(reset.crossing.right), texts(reset), pythonOperators)})`] }] : [])), 'python'),
            ...patMeta.flatMap(({ arr, ai, sideOffset, slotCount }) => (arr.resets.some((r) => r.crossing) ? [
                `        for _m, _pair in enumerate(arr_${ai}_pairs):`,
                ...arr.resets.flatMap((r, si) => {
                    if (!r.crossing) return [];
                    const symTexts = patternSymbolTexts(r.symbols, 'python', { arrayIndex: ai, vector: 'at', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]', time: 'reset', doubleLiteral });
                    return [`            sides[${sideOffset} + _m * ${slotCount} + ${si}] = crossing_side(${emitExpression(compileExpressionNode(r.crossing.left), symTexts, pythonOperators)} - ${emitExpression(compileExpressionNode(r.crossing.right), symTexts, pythonOperators)})`];
                })
            ] : [])),
            '        return sides',
            ''
        ] : []),
        `    def apply_global_resets(reset_time, values${crossings ? ', flow=False, before_resets=None' : ''}):`,
        '        nonlocal resets_established',
        ...(crossings ? ['        sides_now = relationship_sides_of(reset_time, before_resets if before_resets is not None else values)'] : []),
        ...(patMeta.length
            ? [`        resets = Resets(global_reset_held_of, global_reset_values_of, global_reset_targets, global_reset_crosses, global_reset_adds${crossings ? ', global_reset_has_crossing' : ''})`]
            : [`        resets = Resets(global_reset_held_of, global_reset_values_of, [${places.map(globalIndex).join(', ')}], [${places.map((place) => (place.reset.crosses ? 1 : 0)).join(', ')}], [${places.map((place) => (place.reset.adds ? 1 : 0)).join(', ')}]${pythonCrossingArgument(places.map((place) => place.reset))})`]),
        '',
        '        def split():',
        ...nodeRanges.map((range) => `            reset_held_${range.nodeIndex}[:] = resets.held[${range.offset}:${range.offset + range.count}]`),
        `            relationship_reset_held[:] = resets.held[${relationshipOffset}:]`,
        '',
        '        if not resets_established:',
        '            resets.establish(reset_time, values)',
        '            split()',
        '            resets_established = True',
        ...(crossings ? ['            relationship_reset_sides[:] = relationship_sides_of(reset_time, values)'] : []),
        model.instant ? '            return False' : '            return',
        ...(crossings ? [
            '        if flow and len(relationship_reset_sides) == len(sides_now):',
            ...loopedLines(model.relationshipResets.flatMap((reset, index) => (reset.crossing ? [{ key: reset.arrayId, lines: [`            resets.crossed[${relationshipOffset + index}] = 1 if crossing_fires(${reset.crossing.direction}, relationship_reset_sides[${index}], sides_now[${index}]) else 0`] }] : [])), 'python'),
            ...patMeta.flatMap(({ arr, ai, resetOffset, sideOffset, slotCount }) => (arr.resets.some((r) => r.crossing) ? [
                `            for _m in range(len(arr_${ai}_pairs)):`,
                ...arr.resets.flatMap((r, si) => (r.crossing ? [`                resets.crossed[${resetOffset} + _m * ${slotCount} + ${si}] = 1 if crossing_fires(${r.crossing.direction}, relationship_reset_sides[${sideOffset} + _m * ${slotCount} + ${si}], sides_now[${sideOffset} + _m * ${slotCount} + ${si}]) else 0`] : []))
            ] : []))
        ] : []),
        ...nodeRanges.flatMap((range) => [
            `        for index in range(${range.count}):`,
            `            resets.held[${range.offset} + index] = reset_held_${range.nodeIndex}[index] if index < len(reset_held_${range.nodeIndex}) else 0`
        ]),
        `        for index in range(${totalRelResetCount}):`,
        `            resets.held[${relationshipOffset} + index] = relationship_reset_held[index] if index < len(relationship_reset_held) else 0`,
        model.instant ? '        fired = resets.apply(reset_time, values, lambda _time, _values: None)' : '        resets.apply(reset_time, values, lambda _time, _values: None)',
        '        split()',
        ...(crossings ? ['        relationship_reset_sides[:] = relationship_sides_of(reset_time, values)'] : []),
        ...loopedLines(places.map((place, index) => ({ key: place.relationship ? place.reset.arrayId : null, lines: [
            `        if resets.endless and resets.culprit == ${index}:`,
            `            raise RuntimeError(${resetMessages(place.reset).endless('reset_time', 'python')})`,
            `        if resets.not_finite and resets.culprit == ${index}:`,
            `            raise RuntimeError(${resetMessages(place.reset).notFinite('reset_time', 'python')})`
        ] })), 'python'),
        ...patMeta.flatMap(({ arr, ai, resetOffset }) => emitPatternMemberCheckPython(arr, ai, resetOffset, arr.resets.map((r) => r.stateName), '        ')),
        ...(model.instant ? ['        return fired'] : []),
        ''
    ];
}

// The same as cppNodeResetPieces, in Python: `then`, when given, is the indented block that runs after resets that fired.
function pythonNodeResetPieces(model, plan, nodeIndex) {
    if (!plan.resets?.length) return null;
    const crossing = planHasCrossings(plan);
    const capture = hasRelationshipCrossings(model);
    const startLines = [
        `    reset_held_now = reset_conditions_${nodeIndex}(current_time, list(state))`,
        ...(crossing ? [`    reset_sides_now = reset_sides_${nodeIndex}(current_time, list(state))`] : []),
        ...(capture ? ['    reset_before = []'] : [])
    ];
    const call = (time, then = null) => {
        const apply = `apply_resets_${nodeIndex}(${time}, state, reset_held_now${crossing ? ', reset_sides_now' : ''})`;
        if (!capture) return then ? `        if ${apply}:\n${then}` : `        ${apply}`;
        return [
            '        prior = list(state)',
            `        if ${apply}:`,
            '            reset_before = prior',
            ...(then ? [then] : []),
            '        else:',
            '            reset_before = []'
        ].join('\n');
    };
    return { startLines, call };
}

// The same as cppResetBeforeCommitLines, in Python.
function pythonResetBeforeCommitLines(model, plan) {
    if (!hasRelationshipCrossings(model)) return [];
    return plan.node.states.map((state, index) => {
        const target = `reset_before_state[${model.stateRecord.get(state.id).globalIndex}]`;
        return plan.resets?.length ? `    ${target} = reset_before[${index}] if reset_before else state[${index}]` : `    ${target} = state[${index}]`;
    });
}

function pythonResetBoundaryLines(model) {
    if (!hasResets(model)) return [];
    // Beside algebraic states, a reset that fired is a jump (cppResetBoundaryLines).
    const jumped = model.instant ? [
        '        if resets_fired:',
        ...(model.instant.reduction ? ['            instant_project(step * global_time_step, global_state)'] : []),
        '            instant_accept(INSTANT_JUMP, step * global_time_step, global_state, True)'
    ] : [];
    // With relationships' resets, every reset at once on the whole vector (stage 3).
    if (hasRelationshipResets(model)) return model.instant ? ['        resets_fired = apply_global_resets(step * global_time_step, global_state)', ...jumped] : ['        apply_global_resets(step * global_time_step, global_state)'];
    const lines = [...(model.instant ? ['        resets_fired = False'] : []), '        if resets_established:'];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        const list = nodeStateList(model, plan, 'global_state');
        const apply = `apply_resets_${nodeIndex}(step * global_time_step, reset_state_${nodeIndex}, reset_held_${nodeIndex})`;
        lines.push(
            `            reset_state_${nodeIndex} = [${list.join(', ')}]`,
            model.instant ? `            if ${apply}:\n                resets_fired = True` : `            ${apply}`,
            ...list.map((entry, index) => `            ${entry} = reset_state_${nodeIndex}[${index}]`)
        );
    });
    lines.push('        resets_established = True', ...jumped);
    return lines;
}

function pythonResetEndLines(model) {
    const lines = [];
    model.nodePlans.forEach((plan, nodeIndex) => {
        if (!plan.resets?.length) return;
        lines.push(`        reset_held_${nodeIndex}[:] = reset_conditions_${nodeIndex}((step + 1) * global_time_step, [${nodeStateList(model, plan, 'global_state').join(', ')}])`);
    });
    // The relationships' resets at the step's end, before its Updates, with any node's they make true (stage 3); a relationship's crossing
    // across the step read from the states before the step's resets, each node's before its last substep's.
    if (hasRelationshipCrossings(model)) lines.push('        apply_global_resets((step + 1) * global_time_step, global_state, True, reset_before_state)');
    else if (hasRelationshipResets(model)) lines.push('        apply_global_resets((step + 1) * global_time_step, global_state)');
    return lines;
}

function pythonNodeBlockLines(model, providerInfo, isMpi) {
    return model.nodePlans.map((plan, nodeIndex) => {
        const stateCount = plan.node.states.length;
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const emitContribution = (contribution) => (contribution.implementation
            ? emitPythonProviderContribution(contribution, providerInfo.get(contribution))
            : emitPythonRegularContribution(contribution));
        const contributionLines = contributionCode(plan.contributions, emitContribution, 'python');
        const nodeProviderLines = !plan.nodeProvider ? ''
            : plan.nodeProvider.program ? emitPythonNodeProgram(plan.nodeProvider, providerInfo.get(plan.nodeProvider))
            : emitPythonNodeProvider(plan.nodeProvider, providerInfo.get(plan.nodeProvider));
        const advanceLines = pythonProgramAdvanceLines(plan, providerInfo, model);
        // Once, after the last update, as the engine does (see cppAlgebraicLines).
        const algebraicLines = pythonAlgebraicTaskLines(plan, providerInfo);
        const algebraicAtEnd = algebraicLines && ['    algebraic_time = (step + 1) * global_time_step', algebraicLines.split('\n').map((line) => line.replace(/^    /, '')).join('\n')].join('\n');
        const hasPendingAlgebraic = !plan.nodeProvider?.program && plan.nodeProvider?.outputs.some((output) => output.setsValue);
        const commitLines = plan.node.states.map((state, index) => (
            `    global_state[${model.stateRecord.get(state.id).globalIndex}] = state[${index}]`
        )).join('\n');
        // Its resets (docs/proposals/resetAtEvent.md): read at the step's start without firing, and applied at each substep's end.
        const resets = pythonNodeResetPieces(model, plan, nodeIndex);
        const heldNow = resets ? resets.startLines.join('\n') : '';
        const resetLine = resets ? resets.call('current_time + (substep + 1) * node_time_step') : '';
        const body = plan.verletKicked ? [
            `    # Node: ${plan.node.name}`,
            `    state = [${seed}]`,
            heldNow,
            pythonNodeSubstepLines(plan, emitContribution, resets),
            ...advanceLines,
            algebraicAtEnd,
            commitLines,
            ...pythonResetBeforeCommitLines(model, plan)
        ].filter(Boolean).join('\n') : [
            `    # Node: ${plan.node.name}`,
            `    state = [${seed}]`,
            heldNow,
            `    node_time_step = global_time_step / ${plan.substeps}`,
            `    for substep in range(${plan.substeps}):`,
            '        step_time = current_time + substep * node_time_step',
            ...pythonInstantSubstepLines(model, plan, nodeIndex),
            `        derivative = [0.0] * ${stateCount}`,
            hasPendingAlgebraic ? '        pending_algebraic = []' : '',
            contributionLines,
            nodeProviderLines,
            hasPendingAlgebraic ? '        for index, value in pending_algebraic:\n            if not math.isfinite(value): raise RuntimeError("An algebraic output produced a non-finite value.")\n            state[index] = value' : '',
            `        for index in range(${stateCount}):`,
            '            state[index] += node_time_step * derivative[index]',
            ...advanceLines,
            resetLine,
            algebraicAtEnd,
            commitLines,
            ...pythonResetBeforeCommitLines(model, plan)
        ].filter(Boolean).join('\n');
        if (!isMpi) return body;
        return [`    if my_node_start <= ${nodeIndex} < my_node_end:`, body.split('\n').map((line) => `    ${line}`).join('\n')].join('\n');
    }).join('\n');
}

// Euler, node by node, in Python: as cppInstantSubstepLines.
function pythonInstantSubstepLines(model, plan, nodeIndex) {
    const blocks = model.instant?.nodeLocalBlocks[nodeIndex] ?? [];
    if (!blocks.length || plan.substeps <= 1 || plan.verletKicked) return [];
    const places = plan.node.states.map((state) => model.stateRecord.get(state.id).globalIndex);
    return [
        '        if substep > 0:',
        '            instant_local = list(snapshot)',
        ...places.map((place, local) => `            instant_local[${place}] = state[${local}]`),
        ...blocks.map((block) => `            instant_solve_block(${block}, INSTANT_STAGE, step_time, instant_local)`),
        ...places.map((place, local) => `            state[${local}] = instant_local[${place}]`)
    ];
}

// A global step's end beside algebraic states, in Python: as cppInstantStepEndLines.
function pythonInstantStepEndLines(model, providerInfo, whole, updateBlocks = []) {
    const relatch = whole && model.instant.blocks.some((block) => block.latched);
    return [
        ...(model.instant.reduction ? ['        instant_project((step + 1) * global_time_step, global_state)'] : []),
        '        instant_accept(INSTANT_STAGE, (step + 1) * global_time_step, global_state, True)',
        ...(whole ? updateBlocks : []),
        relatch ? '        resolve_constraints_after_jump((step + 1) * global_time_step, global_state)' : '        instant_accept(INSTANT_JUMP, (step + 1) * global_time_step, global_state, True)'
    ];
}

// See generateCpp's mpiSetupLines for the identical partition scheme (contiguous node blocks by
// node count, computed at runtime from the rank count). mpi4py initializes/finalizes MPI on
// import/interpreter-exit automatically, so unlike C++ there is no explicit Init/Finalize here.
function pythonMpiSetupLines(model) {
    return [
        '    comm = MPI.COMM_WORLD',
        '    world_rank = comm.Get_rank()',
        '    world_size = comm.Get_size()',
        `    node_state_offsets = [${nodeStateOffsetLiterals(model)}]`,
        '    nodes_per_rank = -(-node_count // world_size)  # ceiling division',
        '    my_node_start = min(world_rank * nodes_per_rank, node_count)',
        '    my_node_end = min(my_node_start + nodes_per_rank, node_count)',
        '    my_state_start = node_state_offsets[my_node_start]',
        '    my_state_end = node_state_offsets[my_node_end]'
    ].join('\n');
}

// As emitCppStageProviderContribution: a program once a global step, at its start, and held through the stages.
function emitPythonStageProviderContribution(contribution, info) {
    return [
        ...commentLines(contribution.symbols, '        ', '#'),
        '        if internal_step == 0 and stage == 0:',
        '            outputs = OutputCollector()',
        `            ${info.instanceVariable}.evaluate(EvaluationContext(step_time, global_time_step), InputView(${pythonSymbolsDict(contribution.symbols)}), outputs)`,
        '            contribution_value = outputs.gradient',
        contribution.negate ? '            contribution_value = -contribution_value' : '',
        '            if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")',
        `            held_value[${info.index}] = contribution_value`,
        `        derivative[${contribution.outputLocalIndex}] += held_value[${info.index}]`
    ].filter(Boolean).join('\n');
}

// As cppSwitchingLines, in Python.
function pythonSwitchingLines(model, functions, { massMatrix = false } = {}) {
    const fnTotal = switchingCount(functions);
    if (!fnTotal) return [];
    const instant = Boolean(model.instant);
    const lines = [
        '    # Event location (docs/proposals/integrators.md): each comparison of a condition in a Rate equation, g = a - b, watched; the',
        '    # terms read the condition latched through each step, and a step that crosses a switch is retaken to end on it.',
        ...(instant ? pythonInstantSwitchingLines() : []),
        '    def evaluate_switching(time, snapshot, values):',
        '        step_time = time',
        ...(hasWholeResets(functions) ? ['        reset_time = time'] : []),
        ...(readsAlgebraicTime(functions) ? ['        algebraic_time = time'] : []),
        ...(instant ? ['        snapshot = switching_values(snapshot, time)'] : [])
    ];
    let node = -1;
    // A relationship array's member's function reads the whole vector alone, never `state`: it is written without its node's heading, so its
    // array's members can be one loop (src/arrayLoops.mjs).
    lines.push(...loopedLines(functions.map((fn, index) => {
        const entry = { key: fn.arrayId ?? null, lines: [] };
        if (entry.key === null && fn.nodeIndex !== node) {
            node = fn.nodeIndex;
            const plan = model.nodePlans[node];
            entry.lines.push(`        # Node: ${plan.node.name}`);
            entry.lines.push(`        state = [${plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')}]`);
        }
        const texts = symbolTexts(fn.symbols, 'python');
        entry.lines.push(`        values[${index}] = ${emitExpression(compileExpressionNode(fn.left), texts, pythonOperators)} - ${emitExpression(compileExpressionNode(fn.right), texts, pythonOperators)}`);
        return entry;
    }), 'python'));
    const patGroups = functions.patternGroups ?? [];
    for (const g of patGroups) {
        const arr = model.patternArrays[g.arrayIndex];
        if (g.kind === 'sharedNode') {
            const symTexts = patternSymbolTexts(g.symbols, 'python', {
                arrayIndex: g.arrayIndex, vector: 'snapshot', endVars: { node: '_u' }, memberVar: '0',
                time: g.isReset ? 'reset' : 'start', doubleLiteral
            });
            const diff = `${emitExpression(compileExpressionNode(g.left), symTexts, pythonOperators)} - ${emitExpression(compileExpressionNode(g.right), symTexts, pythonOperators)}`;
            lines.push(`        for _u in range(${arr.nodes.length}):`); // i18n-ignore: written into the exported code
            if (g.count < arr.nodes.length) {
                lines.push(`            _fn = arr_${g.arrayIndex}_fn_${g.groupIndex}[_u]`);
                lines.push(`            if _fn < ${fnTotal}:`, `                values[_fn] = ${diff}`);
            } else {
                lines.push(`            values[arr_${g.arrayIndex}_fn_${g.groupIndex}[_u]] = ${diff}`);
            }
        } else {
            const symTexts = patternSymbolTexts(g.symbols, 'python', {
                arrayIndex: g.arrayIndex, vector: 'snapshot', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]',
                time: g.isReset ? 'reset' : 'start', doubleLiteral
            });
            const diff = `${emitExpression(compileExpressionNode(g.left), symTexts, pythonOperators)} - ${emitExpression(compileExpressionNode(g.right), symTexts, pythonOperators)}`;
            lines.push(`        for _m, _pair in enumerate(arr_${g.arrayIndex}_pairs):`); // i18n-ignore: written into the exported code
            lines.push(`            values[${g.baseFn} + _m] = ${diff}`);
        }
    }
    lines.push('');
    if (patGroups.length) {
        lines.push(`    switching_comparisons = [${functions.map((fn) => fn.comparison).join(', ')}]`);
        for (const g of patGroups) lines.push(`    switching_comparisons.extend([${g.comparison}] * ${g.count})`);
        lines.push('    switching = Switching(evaluate_switching, switching_comparisons)');
    } else {
        lines.push(`    switching = Switching(evaluate_switching, [${functions.map((fn) => fn.comparison).join(', ')}])`);
    }
    if (!instant) return [...lines, ...pythonWholeResetLines(model, functions)];
    if (model.instant.blocks.some((block) => block.latched)) lines.push('    instant_latched[0] = switching.latches');
    const resets = hasWholeResets(functions);
    const hook = resets || massMatrix;
    return [...lines, '', ...pythonInstantJumpLines(model), ...pythonWholeResetLines(model, functions, { eventHook: hook }),
        ...(hook ? pythonInstantEventHookLines(model, { resets, massMatrix, crossings: hasWholeCrossings(functions) }) : [])];
}

// cppInstantSwitchingLines in Python.
function pythonInstantSwitchingLines() {
    return [
        '    switching_reads_as_given = [False]',
        '',
        '    def switching_values(given, time):',
        '        if switching_reads_as_given[0]:',
        '            return given',
        '        staged = list(given)',
        '        for block in range(len(instant_block_states)):',
        '            instant_solve_block(block, INSTANT_STAGE, time, staged)',
        '        return staged',
        ''
    ];
}

// cppInstantJumpLines in Python.
function pythonInstantJumpLines(model) {
    const latched = model.instant.blocks.some((block) => block.latched);
    const names = model.instant.unknowns.map((index) => {
        const record = [...model.stateRecord.values()].find((entry) => entry.globalIndex === index);
        return `${record.node.name}'s ${record.state.symbol ?? record.state.name}`;
    }).join(', ');
    return [
        '    def resolve_constraints_after_jump(time, values):',
        ...(model.instant.reduction ? ['        instant_project(time, values)'] : []),
        ...(latched ? [
            '        reading = switching_reads_as_given[0]',
            '        switching_reads_as_given[0] = True',
            '        jump_latches = list(switching.latches)',
            '        read = list(switching.latches)',
            '        instant_accept(INSTANT_JUMP, time, values, True)',
            `        instant_unknowns = [${model.instant.unknowns.join(', ')}]`,
            '        lowest = [values[state] for state in instant_unknowns]',
            '        highest = list(lowest)',
            '        settled = False',
            '        for _pass in range(8):',
            '            switching.relatch(time, values)',
            '            settled = switching.latches == read',
            '            if settled:',
            '                break',
            '            read = list(switching.latches)',
            '            instant_accept(INSTANT_JUMP, time, values, True)',
            '            for index, state in enumerate(instant_unknowns):',
            '                lowest[index] = min(lowest[index], values[state])',
            '                highest[index] = max(highest[index], values[state])',
            '        if not settled:',
            '            switching.relatch(time, values)',
            '            within_solve = all(highest[index] - lowest[index] <= 100.0 * instant_scale(instant_settings, state, values[state]) * instant_threshold(instant_settings)',
            '                               for index, state in enumerate(instant_unknowns))',
            '            if switching.latches != read and within_solve:',
            '                turning = []',
            '                for index in range(len(read)):',
            '                    if switching.latches[index] == read[index]:',
            '                        continue',
            '                    switching.latches[index] = jump_latches[index]',
            '                    turning.append(index)',
            '                instant_accept(INSTANT_JUMP, time, values, True)',
            '                switching.evaluate(time, values, switching.values)',
            '                for index in turning:',
            '                    switching.armed[index] = False',
            '                    if switching.reset_arming and switching.reset_arming[index]:',
            '                        switching.overshoots[index] = max(switching.overshoots[index], abs(switching.values[index]))',
            '            elif switching.latches != read:',
            `                raise RuntimeError(f"At t = {time} s the conditions in the equations of ${pythonStringContents(names)} did not settle after a jump: found on one branch, they turn a condition to the other, 8 times over. The equations may have no consistent values there, as with two switches that each turn the other.")`,
            '        switching_reads_as_given[0] = reading',
        ] : ['        instant_accept(INSTANT_JUMP, time, values, True)']),
        '',
        '    def find_algebraic_states_at_event(time, values):',
        latched ? '        resolve_constraints_after_jump(time, values)' : '        instant_accept(INSTANT_STAGE, time, values, True)',
        ''
    ];
}

// cppInstantEventHookLines in Python.
function pythonInstantEventHookLines(model, { resets, massMatrix, crossings }) {
    return [
        '    def instant_event_hook(reset_time, values):',
        '        switching.landed(reset_time, values)',
        ...(massMatrix ? [
            '        before = list(values)',
            '        find_algebraic_states_at_event(reset_time, values)',
            `        changed = any(_instant_bits(values[state]) != _instant_bits(before[state]) for state in (${model.instant.unknowns.join(', ')},))`,
            ...(resets ? [`        if apply_whole_resets(reset_time, values${crossings ? ', True' : ''}):`, '            changed = True'] : []),
            '        return changed'
        ] : [
            '        find_algebraic_states_at_event(reset_time, values)',
            `        return apply_whole_resets(reset_time, values${crossings ? ', True' : ''})`
        ]),
        '',
        '    resetting = ResettingEvents(switching, instant_event_hook)'
    ];
}

// The same as cppWholeResetLines, in Python.
function pythonWholeResetLines(model, functions, { eventHook = false } = {}) {
    const resets = functions.resets ?? [];
    const patResets = functions.patternResets ?? [];
    if (!resets.length && !patResets.length) return [];
    const totalResetsCount = resets.length + patResets.reduce((sum, entry) => sum + entry.arrayPlan.activeCount * entry.slots.length, 0);
    const fnTotal = switchingCount(functions);
    const crossings = wholeCrossings(functions);
    const patCrossings = functions.patternCrossings ?? [];
    const anyCrossings = crossings.length > 0 || patCrossings.length > 0;
    const sharedRegularCrossings = new Set(crossings.map((c) => c.function)).size < crossings.length;
    const usePostFlipClear = sharedRegularCrossings || patCrossings.length > 0;
    const latchTexts = (entry) => new Map([...entry.latches].map(([key, value]) => [key, value.python]));
    const patLatchMap = (entry) => new Map([...entry.latches].map(([key, spec]) => [key, spec]));
    return [
        "    # Resets (docs/proposals/resetAtEvent.md): each reset's condition read from its comparisons' latches, and its new value from its node's",
        "    # states just before the instant; applied at each event a step lands on, and at each global step's instant.",
        ...(functions.patternGroups?.length ? [
            `    switching.reset_arming = [${functions.map((fn) => (fn.reset ? 1 : 0)).join(', ')}]`,
            ...functions.patternGroups.map((g) => `    switching.reset_arming.extend([${g.isReset ? 1 : 0}] * ${g.count})`)
        ] : [`    switching.reset_arming = [${functions.map((fn) => (fn.reset ? 1 : 0)).join(', ')}]`]),
        `    switching.overshoots = [0.0] * ${fnTotal}`,
        '',
        '    def reset_held_of(_time, _values):',
        // A model with a relationship array (src/arrayLoops.mjs) adds each held condition on its own line, its members' as a loop.
        ...(resets.some((entry) => entry.reset.arrayId != null) || patResets.length ? [
            '        held = []',
            ...loopedLines(resets.map((entry) => ({ key: entry.reset.arrayId ?? null, lines: [`        held.append(1 if ${emitExpression(compileExpressionNode(entry.latched), latchTexts(entry), pythonOperators)} else 0)`] })), 'python'),
            ...patResets.flatMap(({ arrayIndex, slots }) => [
                `        for _m, _pair in enumerate(arr_${arrayIndex}_pairs):`,
                ...slots.map((slot) => {
                    const syms = new Map([...slot.reset.symbols, ...patLatchMap(slot)]);
                    const symTexts = patternSymbolTexts(syms, 'python', { arrayIndex, vector: 'switching.latches', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]', activeVar: '_m', doubleLiteral });
                    return `            held.append(1 if ${emitExpression(compileExpressionNode(slot.latched), symTexts, pythonOperators)} else 0)`; // i18n-ignore: written into the exported code
                })
            ]),
            '        return held'
        ] : [`        return [${resets.map((entry) => `1 if ${emitExpression(compileExpressionNode(entry.latched), latchTexts(entry), pythonOperators)} else 0`).join(', ')}]`]),
        '',
        '    def reset_values_of(reset_time, values, firing):',
        `        next_values = [0.0] * ${totalResetsCount}`,
        ...loopedLines(resets.map((entry, index) => ({ key: entry.reset.arrayId ?? null, lines: [
            `        if firing[${index}]:`,
            // A relationship's reads the whole vector just before the instant.
            entry.relationship ? '            snapshot = values'
                : `            state = [${entry.plan.node.states.map((state) => `values[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')}]`,
            `            next_values[${index}] = ${emitExpression(compileExpressionNode(entry.reset.value), symbolTexts(entry.reset.symbols, 'python'), pythonOperators)}`
        ] })), 'python'),
        ...patResets.flatMap(({ arrayIndex, resetOffset, slots }) => [
            `        for _m, _pair in enumerate(arr_${arrayIndex}_pairs):`,
            `            _base = ${resetOffset} + _m * ${slots.length}`,
            ...slots.flatMap((slot, si) => {
                const symTexts = patternSymbolTexts(slot.reset.symbols, 'python', { arrayIndex, vector: 'values', endVars: { source: '_pair[0]', target: '_pair[1]' }, memberVar: '_pair[2]', time: 'reset', doubleLiteral });
                return [
                    `            if firing[_base + ${si}]:`,
                    `                next_values[_base + ${si}] = ${emitExpression(compileExpressionNode(slot.reset.value), symTexts, pythonOperators)}`
                ];
            })
        ]),
        '        return next_values',
        '',
        ...(patResets.length ? [
            `    whole_reset_targets = [${resets.map((entry) => entry.globalIndex).join(', ')}]`,
            `    whole_reset_crosses = [${resets.map((entry) => (entry.reset.crosses ? 1 : 0)).join(', ')}]`,
            `    whole_reset_adds = [${resets.map((entry) => (entry.reset.adds ? 1 : 0)).join(', ')}]`,
            ...(anyCrossings ? [`    whole_reset_has_crossing = [${resets.map((entry) => (entry.reset.crossing ? 1 : 0)).join(', ')}]`] : []),
            ...patResets.flatMap(({ arrayIndex, slots }) => [
                `    for _pair in arr_${arrayIndex}_pairs:`,
                ...slots.map((slot) => `        whole_reset_targets.append(arr_${arrayIndex}_s_${slot.reset.targetTableIndex}[${slot.reset.role === 'source' ? '_pair[0]' : '_pair[1]'}])`),
                `        whole_reset_crosses.extend([${slots.map((slot) => (slot.reset.crosses ? 1 : 0)).join(', ')}])`,
                `        whole_reset_adds.extend([${slots.map((slot) => (slot.reset.adds ? 1 : 0)).join(', ')}])`,
                ...(anyCrossings ? [`        whole_reset_has_crossing.extend([${slots.map((slot) => (slot.reset.crossing ? 1 : 0)).join(', ')}])`] : [])
            ]),
            `    resets = Resets(reset_held_of, reset_values_of, whole_reset_targets, whole_reset_crosses, whole_reset_adds${anyCrossings ? ', whole_reset_has_crossing' : ''})`
        ] : [
            `    resets = Resets(reset_held_of, reset_values_of, [${resets.map((entry) => entry.globalIndex).join(', ')}], [${resets.map((entry) => (entry.reset.crosses ? 1 : 0)).join(', ')}], [${resets.map((entry) => (entry.reset.adds ? 1 : 0)).join(', ')}]${pythonCrossingArgument(resets.map((entry) => entry.reset))})`
        ]),
        '    resets_this_global_step = [0]',
        '',
        ...pythonWholeCrossingLines(functions, crossings),
        `    def apply_whole_resets(reset_time, values${anyCrossings ? ', at_event=False' : ''}):`,
        ...(anyCrossings ? [
            "        # The crossings that happened along the flow at this event: a crossing function flipped here, in its reset's direction, unless it",
            '        # had been put exactly on zero (by a jump, or at the start), from which its leaving is no crossing.',
            '        if at_event and switching.last_fired == reset_time:',
            ...(usePostFlipClear ? [
                `            flipped_now = [False] * ${fnTotal}`,
                '            for _fn in switching.last_flipped:',
                '                flipped_now[_fn] = True',
                ...loopedLines(crossings.map(({ index, function: fn, direction }) => ({ key: resets[index].reset.arrayId ?? null, lines: [
                    `            if flipped_now[${fn}]:`,
                    `                resets.crossed[${index}] = 1 if not crossing_zero[${fn}] and ${direction === 2 ? 'True' : direction === 1 ? `switching.latches[${fn}] != 0.0` : `switching.latches[${fn}] == 0.0`} else 0`
                ] })), 'python'),
                ...patCrossings.flatMap(({ arrayIndex, resetOffset, slotCount, slotIndex, crossingSpec, direction }) => {
                    const fnExpr = crossingSpec.shared
                        ? `arr_${arrayIndex}_fn_${crossingSpec.groupIndex}[${crossingSpec.end === 'source' ? '_pair[0]' : '_pair[1]'}]`
                        : `${crossingSpec.baseFn} + _m`;
                    const dirCond = direction === 2 ? 'True' : direction === 1 ? 'switching.latches[_fn] != 0.0' : 'switching.latches[_fn] == 0.0';
                    return [
                        `            for _m, _pair in enumerate(arr_${arrayIndex}_pairs):`,
                        `                _fn = ${fnExpr}`,
                        '                if flipped_now[_fn]:',
                        `                    resets.crossed[${resetOffset} + _m * ${slotCount} + ${slotIndex}] = 1 if not crossing_zero[_fn] and (${dirCond}) else 0`
                    ];
                }),
                '            for _fn in switching.last_flipped:',
                '                crossing_zero[_fn] = 0'
            ] : loopedLines(crossings.map(({ index, function: fn, direction }) => ({ key: resets[index].reset.arrayId ?? null, lines: [
                `            if ${fn} in switching.last_flipped:`,
                `                resets.crossed[${index}] = 1 if not crossing_zero[${fn}] and ${direction === 2 ? 'True' : direction === 1 ? `switching.latches[${fn}] != 0.0` : `switching.latches[${fn}] == 0.0`} else 0`,
                `                crossing_zero[${fn}] = 0`
            ] })), 'python'))
        ] : []),
        '        before = len(resets.fired)',
        model.instant ? '        changed = resets.apply(reset_time, values, lambda when, reached: (resolve_constraints_after_jump(when, reached), switching.relatch(when, reached, True)))'
            : '        changed = resets.apply(reset_time, values, lambda when, reached: switching.relatch(when, reached, True))',
        ...(anyCrossings ? ['        if changed or not at_event:', '            resync_crossings(reset_time, values)'] : []),
        '        resets_this_global_step[0] += len(resets.fired) - before',
        '        resets.fired.clear()',
        ...loopedLines(resets.map((entry, index) => ({ key: entry.reset.arrayId ?? null, lines: [
            `        if resets.endless and resets.culprit == ${index}:`,
            `            raise RuntimeError(${resetMessages(entry.reset).endless('reset_time', 'python')})`,
            `        if resets.not_finite and resets.culprit == ${index}:`,
            `            raise RuntimeError(${resetMessages(entry.reset).notFinite('reset_time', 'python')})`
        ] })), 'python'),
        ...patResets.flatMap(({ arrayIndex, arrayPlan, resetOffset, slots }) => emitPatternMemberCheckPython(arrayPlan, arrayIndex, resetOffset, slots.map((s) => s.reset.stateName), '        ')),
        '        if switching.chattering and resets_this_global_step[0]:',
        '            raise RuntimeError(f"Resets fired without end within one global step, ending at {reset_time} s: the model asks for infinitely many resets in a finite time. Give it a way to come to rest.")',
        '        return changed',
        '',
        ...(eventHook ? [] : [
            '    # At an event a step landed on: what the landed state reads of the conditions that flipped there is part of the event, then the resets.',
            '    def apply_event_resets(reset_time, values):',
            '        switching.landed(reset_time, values)',
            `        return apply_whole_resets(reset_time, values${anyCrossings ? ', True' : ''})`,
            '',
            '    resetting = ResettingEvents(switching, apply_event_resets)'
        ])
    ];
}

const resettingEventsPython = `class ResettingEvents:
    """The events a whole-model method is given when the model has resets (docs/proposals/resetAtEvent.md): the switching conditions', and
    after a step that landed on an event is accepted, the resets that fire there, applied to the states."""

    def __init__(self, inner, on_reset):
        self.inner = inner
        self.on_reset = on_reset

    @property
    def latches(self):
        return self.inner.latches

    def active(self):
        return self.inner.active()

    def begin_step(self, time, states):
        self.inner.begin_step(time, states)

    def locate(self, from_time, to_time, at):
        return self.inner.locate(from_time, to_time, at)

    def fire(self, time):
        self.inner.fire(time)

    def accepted(self, time, step, states):
        # Programs advanced after each step the method accepts, when the inner events advance them.
        accepted = getattr(self.inner, "accepted", None)
        return bool(accepted(time, step, states)) if accepted is not None else False

    def reset(self, time, states):
        return self.on_reset(time, states)
`;


function pythonWholeModelLoopLines(model, providers, providerInfo, meta, isMpi) {
    const located = switchingCount(meta.switching) > 0;
    const rejection = meta.method === 'rungeKutta4' ? 'RuntimeError' : 'StageRejected';
    const programs = programEntries(model).length > 0;
    const stageBlocks = model.nodePlans.map((plan, nodeIndex) => {
        const seed = plan.node.states.map((state) => `snapshot[${model.stateRecord.get(state.id).globalIndex}]`).join(', ');
        const body = [
            `        # Node: ${plan.node.name}`,
            `        state = [${seed}]`,
            `        derivative = [0.0] * ${plan.node.states.length}`,
            ...(plan.contributions.length ? [contributionCode(plan.contributions, (contribution) => (
                contribution.program ? emitPythonStageProgramContribution(contribution, providerInfo.get(contribution), rejection)
                    : contribution.implementation ? emitPythonStageProviderContribution(contribution, providerInfo.get(contribution)) : emitPythonRegularContribution(contribution)
            ), 'python')] : []),
            ...(plan.nodeProvider?.program ? [emitPythonNodeProgram(plan.nodeProvider, providerInfo.get(plan.nodeProvider), rejection)] : []),
            ...integratedLocalIndexes(plan).map((local) => `        rates[${model.stateRecord.get(plan.node.states[local].id).globalIndex}] = derivative[${local}]`)
        ].join('\n');
        if (!isMpi) return body;
        return [`        if my_node_start <= ${nodeIndex} < my_node_end:`, body.split('\n').map((line) => `    ${line}`).join('\n')].join('\n');
    }).join('\n');
    const updateBlocks = model.nodePlans.filter((plan) => plan.algebraic.length).map((plan) => [
        `        # Updates: ${plan.node.name}`,
        `        state = [${plan.node.states.map((state) => `global_state[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')}]`,
        '        node_time_step = global_time_step / steps_per_global_step',
        '        algebraic_time = (step + 1) * global_time_step',
        pythonAlgebraicTaskLines(plan, providerInfo),
        ...plan.node.states.map((state, index) => `        global_state[${model.stateRecord.get(state.id).globalIndex}] = state[${index}]`)
    ].join('\n'));
    const adaptive = isExplicitPair(meta.method);
    // The adaptive method's Python function: Dormand–Prince 5(4)'s or Tsit5's, with the same arguments.
    const adaptiveCall = meta.method === 'tsit5' ? 'tsit5_global_step' : 'dormand_prince_54_global_step';
    const bdf = meta.method === 'bdf';
    const stiff = isRosenbrock(meta.method) || bdf;
    // With resets the method is given `resetting`, the switching conditions with the resets applied at the events located.
    const withResets = hasWholeResets(meta.switching);
    const instantHook = Boolean(model.instant) && located && (withResets || Boolean(meta.massMatrix));
    const switchingEvents = withResets || instantHook ? 'resetting' : 'switching';
    // Algebraic states: kept at every step the method accepts (instant_events); in the mass-matrix form integrated by the method.
    const instant = Boolean(model.instant);
    const massMatrix = meta.massMatrix ?? null;
    const corners = Boolean(massMatrix && model.schedules.length);
    const events = instant ? (adaptive || stiff ? 'instant_events' : null) : programs ? (withResets ? 'program_resetting' : 'program_events') : located ? switchingEvents : null;
    const eventsArgument = events ? `, ${events}` : '';
    const rungeKutta4Call = (start, size, steps, evaluate) => (located
        ? `runge_kutta_4_global_step_with_events(${start}, ${size}, ${steps}, global_state, integrated, ${switchingEvents}, ${evaluate})`
        : `runge_kutta_4_global_step(${start}, ${size}, ${steps}, global_state, integrated, ${evaluate})`);
    const schedulesBreakpoints = model.schedules.length
        ? ['        times = sorted(time for _hold, schedule_times, _values in PARAMETER_SCHEDULES for time in schedule_times if from_time < time < to_time)']
        : ['        times = []'];
    return [
        `    # ${integrationMethod(meta.method).summaryName}, the whole model at once: every node evaluated at each stage from every node's`,
        "    # stage values. Values set from other states (Updates) hold through the stages and are set at each global step's end.",
        `    steps_per_global_step = ${adaptive || stiff ? 1 : meta.stepsPerGlobalStep}`,
        `    integrated = [${integratedFlags(model).map((flag) => (flag ? 'True' : 'False')).join(', ')}]`,
        providers.length ? `    held_value = [0.0] * ${providers.length}` : '',
        ...((model.patternArrays ?? []).length ? patternArraySetupLines(model, meta.switching, 'python', '    ', {
            needsPairsFn: (arr) => arr.resets.length > 0 || arr.hasTwoEndedSwitching, doubleLiteral, pythonStringContents
        }) : []),
        ...pythonSwitchingLines(model, meta.switching ?? [], { massMatrix: Boolean(massMatrix) }),
        '',
        ...(instant ? [
            "    # An accepted step's values with the algebraic states found and kept there (acceptedStageValues).",
            '    def instant_accepted(time, _step, states):',
            ...(projectsAtAcceptedSteps(model, meta.method, massMatrix) ? [
                '        projected = instant_project(time, states)',
                '        instant_accept(INSTANT_STAGE, time, list(states), True)',
                '        return projected'
            ] : [
                '        instant_accept(INSTANT_STAGE, time, list(states), True)',
                '        return False'
            ]),
            ''
        ] : []),
        ...(massMatrix ? pythonMassMatrixLines(model, corners, located) : []),
        '    def evaluate_stage(internal_step, stage, step_time, snapshot, rates):',
        '        node_time_step = global_time_step / steps_per_global_step',
        // The algebraic states found at the stage, in a copy of its states (withStageValues); in the mass-matrix form read as given, their
        // residuals worked out for their slots.
        ...(massMatrix ? ['        instant_residuals(step_time, snapshot)']
            : instant ? ['        snapshot = list(snapshot)', '        instant_solve_all(INSTANT_STAGE, step_time, snapshot)'] : []),
        stageBlocks,
        ...(massMatrix ? [`        for state in (${model.instant.unknowns.join(', ')},):`, '            rates[state] = mass_matrix_residuals[state]'] : []),
        ...(isMpi ? [
            '        gathered_chunks = comm.allgather(rates[my_state_start:my_state_end])',
            '        rates[:] = [value for chunk in gathered_chunks for value in chunk]'
        ] : []),
        '',
        ...(adaptive || stiff ? [
            `    # ${adaptive ? 'Adaptive' : bdf ? 'BDF' : 'Stiff'}: its error norm summed node by node, in the engine's order; its tolerances; and ${bdf ? 'its table of differences' : "the controller's memory"}, carried`,
            '    # from one global step to the next. Its first evaluation of a global step is at its start, where held programs are evaluated.',
            `    error_groups = [${errorGroupsOf(model).map((group) => `[${group.join(', ')}]`).join(', ')}]`,
            `    relative_tolerance = ${doubleLiteral(meta.tolerance.relative)}`,
            `    absolute_tolerance = [${meta.absoluteTolerances.map(doubleLiteral).join(', ')}]`,
            `    fixed_steps = ${meta.fixedSteps}`,
            ...(adaptive ? ['    controller = DormandPrince54Controller()'] : bdf ? [
                "    # The Jacobian's structure from the model's graph: the states each state's derivative reads.",
                `    stage_reads = [${meta.stageReads.map((reads) => `[${reads.join(', ')}]`).join(', ')}]`,
                ...pythonStiffSystemLines(massMatrix, 'make_stiff_system'),
                ...pythonExactJacobianLines(model, meta.exactJacobian),
                '    history = BdfHistory()',
                ...(switchingCount(meta.switching) > 0 ? ['    bdf_latches = list(switching.latches)'] : [])
            ] : [
                "    # The Jacobian's structure from the model's graph: the states each state's derivative reads at a stage.",
                `    stage_reads = [${meta.stageReads.map((reads) => `[${reads.join(', ')}]`).join(', ')}]`,
                ...pythonStiffSystemLines(massMatrix, 'make_rodas_4_system'),
                ...pythonExactJacobianLines(model, meta.exactJacobian),
                `    reads_time = ${meta.stagesReadTime ? 'True' : 'False'}`,
                '    controller = Rodas4Controller()'
            ]),
            '',
            '    def evaluate_adaptive(evaluation, step_time, snapshot, rates):',
            '        evaluate_stage(0, evaluation, step_time, snapshot, rates)',
            '',
            '    # Where a stored schedule jumps or turns, as the engine finds them: every step lands there.',
            '    def breakpoints_within(from_time, to_time):',
            ...schedulesBreakpoints,
            `        gap = max(1e-9 * (to_time - from_time), 1e3 * ${adaptive ? 'DP_EPSILON' : 'STIFF_EPSILON'} * max(abs(from_time), abs(to_time)))`,
            '        kept = []',
            '        for time in times:',
            '            if time - from_time <= gap or to_time - time <= gap:',
            '                continue',
            '            if kept and time - kept[-1] <= gap:',
            '                continue',
            '            kept.append(time)',
            '        return kept',
            ''
        ] : []),
        ...(programs ? pythonAdvanceProgramsLines(model, providerInfo) : []),
        programs && !instant ? `    program_events = ProgramStepEvents(${located ? 'switching' : 'None'}, advance_programs)` : '',
        ...(programs && withResets && !instant ? ['    program_resetting = ResettingEvents(program_events, apply_event_resets)'] : []),
        // Beside algebraic states the programs are advanced from the states with them found and kept (advanceProgramsAfter).
        ...(programs && instant ? [
            '    def instant_step_accepted(time, size, states):',
            ...(projectsAtAcceptedSteps(model, meta.method, massMatrix) ? ['        projected = instant_project(time, states)'] : []),
            '        accepted = list(states)',
            '        instant_accept(INSTANT_STAGE, time, accepted, True)',
            projectsAtAcceptedSteps(model, meta.method, massMatrix) ? '        return advance_programs(time, size, accepted) or projected' : '        return advance_programs(time, size, accepted)',
            ''
        ] : []),
        programs && bdf ? '    program_memory_ticked = False' : '',
        ...(instant && (adaptive || stiff) ? [`    instant_events = InstantStepEvents(${programs ? 'instant_step_accepted' : 'instant_accepted'}, ${massMatrix ? 'instant_restart' : 'None'}, ${located ? switchingEvents : 'None'})`] : []),
        ...(corners ? pythonCornersAtEndsLines() : []),
        '    steps = math.ceil(target_time / global_time_step - 1e-9)',
        '    for step in range(steps):',
        '        current_time = step * global_time_step',
        programs ? '        snapshot = list(global_state)' : '',
        ...(located && instant ? ['        if not switching.established:', '            switching_reads_as_given[0] = True'] : []),
        located && !withResets ? '        switching.begin_global_step(current_time, global_state)' : '',
        ...(located && instant && !withResets ? ['        switching_reads_as_given[0] = False'] : []),
        ...(withResets ? [
            '        first_reading = not switching.established',
            '        switching.begin_global_step(current_time, global_state)',
            ...(instant ? ['        switching_reads_as_given[0] = False'] : []),
            '        resets_this_global_step[0] = 0',
            '        if first_reading:',
            '            resets.establish(current_time, global_state)',
            ...(hasWholeCrossings(meta.switching) ? ['            resync_crossings(current_time, global_state)'] : []),
            '        else:',
            '            apply_whole_resets(current_time, global_state)'
        ] : []),
        ...(corners ? ['        corners_at_ends(current_time, min(target_time, (step + 1) * global_time_step))'] : []),
        adaptive
            ? ['        end_time = min(target_time, (step + 1) * global_time_step)',
                `        ${adaptiveCall}(current_time, end_time, global_state, integrated, error_groups, relative_tolerance, absolute_tolerance,`,
                `${' '.repeat(9 + adaptiveCall.length)}[] if fixed_steps else breakpoints_within(current_time, end_time), [], fixed_steps, controller, evaluate_adaptive,`,
                `${' '.repeat(9 + adaptiveCall.length)}lambda _time, _values: None${eventsArgument})`].join('\n')
            : bdf
            ? ['        end_time = min(target_time, (step + 1) * global_time_step)',
                '        # The table starts again at order 1 where a schedule turns a corner at this very instant, as the engine starts it.',
                '        around = breakpoints_within(current_time - global_time_step, current_time + global_time_step)',
                `        restart = any(abs(time - current_time) <= max(1e-9 * global_time_step, 1e3 * STIFF_EPSILON * abs(current_time)) for time in around)${located ? ' or switching.latches != bdf_latches' : ''}${programs ? ' or program_memory_ticked' : ''}`,
                programs ? '        program_memory_ticked = False' : '',
                '        bdf_global_step(current_time, end_time, global_state, system, relative_tolerance, absolute_tolerance, breakpoints_within(current_time, end_time), [],',
                `                        restart, history, evaluate_adaptive, lambda _time, _values: None${eventsArgument})`,
                ...(located ? ['        bdf_latches = list(switching.latches)'] : [])].filter(Boolean).join('\n')
            : stiff
            ? ['        end_time = min(target_time, (step + 1) * global_time_step)',
                `        ${meta.method === 'rodas5p' ? 'rodas_5p' : 'rodas_4'}_global_step(current_time, end_time, global_state, system, relative_tolerance, absolute_tolerance,`,
                '                            [] if fixed_steps else breakpoints_within(current_time, end_time), [], fixed_steps, reads_time, controller, evaluate_adaptive,',
                `                            lambda _time, _values: None${eventsArgument})`].join('\n')
            : instant
                // Algebraic states are kept after every internal step: the global step taken as its internal steps one at a time.
                ? ['        internal = global_time_step / float(steps_per_global_step)',
                    '        for internal_step in range(steps_per_global_step):',
                    '            start = current_time + float(internal_step) * internal',
                    `            ${rungeKutta4Call('start', 'internal', '1', 'lambda _step, stage, time, values, rates, internal_step=internal_step: evaluate_stage(internal_step, stage, time, values, rates)')}`,
                    '            end = (step + 1) * global_time_step if internal_step + 1 == steps_per_global_step else current_time + float(internal_step + 1) * internal',
                    `            ${programs ? 'instant_step_accepted' : 'instant_accepted'}(end, internal, global_state)`].join('\n')
            : programs
                ? ['        if programs_advance_each_step:',
                    '            internal = global_time_step / float(steps_per_global_step)',
                    '            for internal_step in range(steps_per_global_step):',
                    '                start = current_time + float(internal_step) * internal',
                    `                ${rungeKutta4Call('start', 'internal', '1', 'lambda _step, stage, time, values, rates, internal_step=internal_step: evaluate_stage(internal_step, stage, time, values, rates)')}`,
                    '                end = (step + 1) * global_time_step if internal_step + 1 == steps_per_global_step else current_time + float(internal_step + 1) * internal',
                    '                advance_programs(end, internal, global_state)',
                    '        else:',
                    `            ${rungeKutta4Call('current_time', 'global_time_step', 'steps_per_global_step', 'evaluate_stage')}`].join('\n')
                : `        ${rungeKutta4Call('current_time', 'global_time_step', 'steps_per_global_step', 'evaluate_stage')}`,
        ...(withResets ? [
            '        if switching.chattering and resets_this_global_step[0]:',
            '            raise RuntimeError(f"Resets fired without end within the global step ending at {(step + 1) * global_time_step} s: the model asks for infinitely many resets in a finite time. Give it a way to come to rest.")'
        ] : []),
        ...(instant ? pythonInstantStepEndLines(model, providerInfo, true, updateBlocks) : updateBlocks),
        ...(programs ? pythonProgramStepEndLines(model, providerInfo, bdf) : [])
    ];
}

// The stiff method's system in Python: as cppStiffSystemLines.
function pythonStiffSystemLines(massMatrix, maker) {
    if (!massMatrix) return [`    system = ${maker}(integrated, stage_reads, error_groups)`];
    return [
        '    # The mass-matrix form: the algebraic states integrated too, M zero on their rows, their error measured in a group of their own.',
        `    mass_integrated = [${massMatrix.integrated.map((flag) => (flag ? 'True' : 'False')).join(', ')}]`,
        `    algebraic_states = [${massMatrix.algebraic.map((flag) => (flag ? 'True' : 'False')).join(', ')}]`,
        `    mass_error_groups = [${massMatrix.errorGroups.map((group) => `[${group.join(', ')}]`).join(', ')}]`,
        '    system = make_stiff_system_with_algebraic(mass_integrated, stage_reads, mass_error_groups, algebraic_states)'
    ];
}

// The mass-matrix form's own functions in Python: as cppMassMatrixLines.
function pythonMassMatrixLines(model, corners, located = false) {
    const { unknowns } = model.instant;
    return [
        `    mass_matrix_residuals = [0.0] * ${model.globalStateCount}`,
        ...(corners ? [
            '    corner_after_start = [math.nan]',
            '    corner_before_end = [math.nan]',
            '    corner_end = [math.nan]',
            '',
            '    def residual_time(time):',
            '        if time < corner_after_start[0]:',
            '            return corner_after_start[0]',
            '        if corner_before_end[0] <= time < corner_end[0]:',
            '            return math.nextafter(corner_before_end[0], -math.inf)',
            '        return time',
            ''
        ] : [
            '    def residual_time(time):',
            '        return time',
            ''
        ]),
        '    def instant_residuals(given_time, states):',
        '        time = residual_time(given_time)',
        ...(heldPartsOf(model).length ? [`        instant_held[:] = [None] * ${heldPartsOf(model).length}`] : []),
        '        scratch = list(states)',
        '        for index in range(len(mass_matrix_residuals)):',
        '            mass_matrix_residuals[index] = 0.0',
        '        for block, block_states in enumerate(instant_block_states):',
        '            y = [scratch[state] for state in block_states]',
        '            r = [0.0] * len(block_states)',
        '            try:',
        '                instant_residual(block, scratch, time, y, r)',
        '            except InstantPartNonFinite as error:',
        '                raise StageRejected(str(error))',
        '            for row, state in enumerate(block_states):',
        '                mass_matrix_residuals[state] = r[row]',
        '',
        '    def instant_restart(time, values):',
        '        before = list(values)',
        // With parts whose conditions are latched, as at an event (cppInstantRestartLines).
        located && model.instant.blocks.some((block) => block.latched) ? '        find_algebraic_states_at_event(time, values)' : '        instant_accept(INSTANT_STAGE, time, values, True)',
        `        return any(_instant_bits(values[state]) != _instant_bits(before[state]) for state in (${unknowns.join(', ')},))`,
        ''
    ];
}

// corners_at_ends(from_time, to_time) in Python: as cppCornersAtEndsLines.
function pythonCornersAtEndsLines() {
    return [
        '    def corners_at_ends(from_time, to_time):',
        '        corner_after_start[0] = corner_before_end[0] = corner_end[0] = math.nan',
        '',
        '        def near(corner, at):',
        '            return abs(corner - at) <= max(1e-9 * global_time_step, 1e3 * STIFF_EPSILON * abs(at))',
        '',
        '        at_start = False',
        '        for corner in breakpoints_within(from_time - global_time_step, to_time + global_time_step):',
        '            if near(corner, from_time):',
        '                at_start = True',
        '                if corner > from_time:',
        '                    corner_after_start[0] = corner',
        '            if near(corner, to_time) and corner < to_time:',
        '                corner_before_end[0] = corner',
        '                corner_end[0] = to_time',
        '        if at_start:',
        '            instant_restart(from_time if math.isnan(corner_after_start[0]) else corner_after_start[0], global_state)',
        ''
    ];
}

function generatePython(model, providers, meta, document) {
    let providerIndex = 0;
    const providerInfo = new Map();
    const providerBlocks = providers.map((provider) => {
        if (provider.program) {
            // A program in the current format: its class renamed as the older ones are, its import from konjugate.v2 left out (the SDK is
            // pasted in once).
            const match = provider.implementation.source.match(/^class\s+(\w+)\s*\(\s*(?:Relationship|Node)\s*\)\s*:/m);
            if (!match) throw new LocalizedError('codeExport.noProgramClass', { entity: provider.entity });
            const uniqueName = `${match[1]}Program${providerIndex}`;
            providerIndex += 1;
            providerInfo.set(provider, { className: uniqueName, instanceVariable: `${uniqueName.charAt(0).toLowerCase()}${uniqueName.slice(1)}${provider.patternLoop ? 'Instances' : ''}`, index: providerIndex - 1 });
            const tables = arrayProgramTableLines(provider, 'python');
            return provider.implementation.source.replace(/^from konjugate\.v2 import\s*(\([^)]*\)|[^\n]*)\n?/m, '')
                .replace(new RegExp(`\\bclass\\s+${match[1]}\\s*\\(`), `class ${uniqueName}(`) + (tables.length ? `\n\n${tables.join('\n')}\n` : '');
        }
        const { className, pattern } = pythonProviderClassName(provider.implementation.source, provider.entity);
        const uniqueName = `${className}Provider${providerIndex}`;
        providerIndex += 1;
        providerInfo.set(provider, { className: uniqueName, instanceVariable: `${uniqueName.charAt(0).toLowerCase()}${uniqueName.slice(1)}`, index: providerIndex - 1 });
        const withoutImport = provider.implementation.source.replace(/^from konjugate import\s*(\([^)]*\)|[^\n]*)\n?/m, '');
        return withoutImport.replace(pattern, `class ${uniqueName}(`);
    });

    shareProgramInstances(model, providerInfo);
    const isMpi = meta.parallelism === 'mpi';
    const nodeCount = model.nodePlans.length;
    const nodeBlocks = pythonNodeBlockLines(model, providerInfo, isMpi);

    const providerInstances = providers.map((provider) => {
        const info = providerInfo.get(provider);
        if (provider.patternLoop) return `    ${info.instanceVariable} = [ProgramInstance(${info.className}) for _ in range(${provider.patternLoop.arrayPlan.activeCount})]`;
        if (provider.program) return `    ${info.instanceVariable} = ProgramInstance(${info.className})`;
        return [
            `    ${info.instanceVariable} = ${info.className}()`,
            `    ${info.instanceVariable}.initialize(InitializationContext(0))`
        ].join('\n');
    }).join('\n');

    const header = `# Generated by Konjugate's "Export simulation code" feature from "${document.metadata?.projectName ?? 'this project'}".\n`
        + ownershipNotice(document, '# ')
        + `# Reproduces one ${meta.method === 'nodeByNode' ? 'Explicit Euler' : integrationMethod(meta.method).name} run of the model as it was when exported. See docs/codeExport.md\n`
        + `# for exactly what is (and is not) reproduced.\n#\n`
        + `${runInstructions('python', meta, '# ')}\n#\n${stateIndexComment(model, '# ')}\n`;

    const escapedHeader = pythonStringContents(csvHeader(model));

    const outputSetupLines = isMpi ? [
        "    output = open(output_path, 'w') if world_rank == 0 else None",
        '    if output:',
        `        output.write("${escapedHeader}\\n")`,
        '    def write_row(time):',
        '        if output is None:',
        '            return',
        '        output.write(",".join(f"{value:.10g}" for value in [time, *global_state]) + "\\n")'
    ] : [
        "    output = open(output_path, 'w')",
        `    output.write("${escapedHeader}\\n")`,
        '    def write_row(time):',
        '        output.write(",".join(f"{value:.10g}" for value in [time, *global_state]) + "\\n")'
    ];

    const gatherLines = isMpi ? [
        '        gathered_chunks = comm.allgather(global_state[my_state_start:my_state_end])',
        '        global_state = [value for chunk in gathered_chunks for value in chunk]',
        // With a relationship's crossing, the states before the step's resets, gathered as the states are.
        ...(hasRelationshipCrossings(model) ? [
            '        gathered_chunks = comm.allgather(reset_before_state[my_state_start:my_state_end])',
            '        reset_before_state = [value for chunk in gathered_chunks for value in chunk]'
        ] : [])
    ] : [];

    const source = [
        header,
        'import argparse',
        model.schedules.length || model.instant || hasUpdateRings(model) ? 'import bisect' : '',
        'import math',
        ...(hasUpdateRings(model) ? ['import sys'] : []),
        isMpi ? 'from mpi4py import MPI' : '',
        '',
        providers.some((provider) => !provider.program) ? `${pythonSdkModule}\n` : '',
        // The program SDK (version 2) as it is, for the programs in the current format.
        providers.some((provider) => provider.program) ? `# --- vendored from engine/sdk/python/konjugate/v2 (the program SDK) ---\n${programSdkPython}\n# --- end of the program SDK ---\n\n\n${programRuntimePython}\n` : '',
        providerBlocks.join('\n\n\n'),
        '',
        pythonScheduleLines(model),
        meta.method === 'rungeKutta4' ? `${rungeKutta4Python}\n` : '',
        isExplicitPair(meta.method) ? `${dormandPrince54Python}\n` : '',
        meta.method === 'tsit5' ? `${tsit5Python}\n` : '',
        isRosenbrock(meta.method) || meta.method === 'bdf' || model.instant || hasUpdateRings(model) ? `${stiffSystemPython}\n` : '',
        isRosenbrock(meta.method) ? `${rodas4Python}\n` : '',
        meta.method === 'rodas5p' ? `${rodas5pPython}\n` : '',
        switchingCount(meta.switching) > 0 ? `${eventsPython}\n` : '',
        meta.method === 'bdf' ? `${bdfPython}\n` : '',
        ...(hasResets(model) ? [`${resetsPython}\n`] : []),
        ...(hasWholeResets(meta.switching) || (model.instant && meta.massMatrix && switchingCount(meta.switching) > 0) ? [`${resettingEventsPython}\n`] : []),
        // Algebraic states: the Newton block's port (instantSolve.py, line for line instantSolve.hpp) and the block as it solves it.
        ...(model.instant ? [`${instantSolvePython}\n`, `${pythonInstantClasses}\n`] : hasUpdateRings(model) ? [`${instantSolvePython}\n`] : []),
        ...(hasUpdateRings(model) ? [`${pythonUpdateRingSolver}\n`] : []),
        ...(model.instant?.reduction ? [`${pythonDerivedProjection}\n`] : []),
        'def run(target_time, output_path):',
        `    global_time_step = ${doubleLiteral(meta.globalTimeStep)}`,
        `    output_interval = ${doubleLiteral(meta.outputInterval)}`,
        '    output_every_step = round(output_interval / global_time_step)',
        `    node_count = ${nodeCount}`,
        isMpi ? pythonMpiSetupLines(model) : '',
        providerInstances,
        `    global_state = [${initialStateLiterals(model)}]`,
        ...pythonProgramStartAndInstant(model, providerInfo),
        pythonSettleLines(model, providerInfo),
        ...[pythonFittedStartLines(model)].filter(Boolean),
        ...(model.instant ? [
            ...pythonInstantLines(model, meta.instant, { rejects: isExplicitPair(meta.method) || isRosenbrock(meta.method) || meta.method === 'bdf', emit: (node, texts) => emitExpression(node, texts, pythonOperators), doubleLiteral, programs: instantProgramEmitter(model, providerInfo, 'python') }),
            ...(model.instant.reduction ? [...pythonDerivedLines(model, { emit: (node, texts) => emitExpression(node, texts, pythonOperators) }), '    instant_project_start(0.0, global_state)'] : []),
            '    # The algebraic and found states at the start, found from the initial values and kept.',
            '    instant_accept(INSTANT_START, 0.0, global_state, True)'
        ] : []),
        outputSetupLines.join('\n'),
        '    write_row(0)',
        ...(meta.method !== 'nodeByNode' ? pythonWholeModelLoopLines(model, providers, providerInfo, meta, isMpi) : [
            ...pythonResetDeclarations(model),
            '    steps = math.ceil(target_time / global_time_step - 1e-9)',
            '    for step in range(steps):',
            ...pythonResetBoundaryLines(model),
            '        snapshot = list(global_state)',
            '        current_time = step * global_time_step',
            nodeBlocks.split('\n').map((line) => `    ${line}`).join('\n'),
            ...gatherLines,
            ...pythonResetEndLines(model),
            ...(model.instant ? pythonInstantStepEndLines(model, providerInfo, true, model.oncePerStep ? [pythonOncePerStepLines(model)] : [])
                : model.oncePerStep ? [pythonOncePerStepLines(model)] : []),
            ...pythonProgramStepEndLines(model, providerInfo)
        ]),
        '        if (step + 1) % output_every_step == 0:',
        '            write_row((step + 1) * global_time_step)',
        '    if output:',
        '        output.close()',
        '        print(f"Wrote {output_path}")',
        '',
        '',
        'if __name__ == "__main__":',
        '    parser = argparse.ArgumentParser()',
        `    parser.add_argument("--target-time", type=float, default=${doubleLiteral(meta.defaultTargetTime)})`,
        '    parser.add_argument("--output", type=str, default="results.csv")',
        '    arguments = parser.parse_args()',
        '    run(arguments.target_time, arguments.output)',
        ''
    ].join('\n');
    return source.includes('_divide(') ? source.replace('\nimport math\n', `\nimport math\n\n\n${pythonDivide}\n`) : source;
}

// Division as C++ and the engine divide it (IEEE 754), for the expressions the Python export writes (pythonOperators' Divide).
const pythonDivide = [
    'def _divide(numerator, denominator):',
    '    # As C++ divides: by zero a signed infinity, or NaN for 0/0 (Python raises ZeroDivisionError).',
    '    try:',
    '        return numerator / denominator',
    '    except ZeroDivisionError:',
    '        if numerator != numerator or numerator == 0:',
    '            return math.nan',
    '        return math.copysign(math.inf, numerator) * math.copysign(1.0, denominator)',
    ''
].join('\n');

const pythonSdkModule = `# --- vendored from engine/sdk/python/konjugate (author-facing provider SDK types) ---
from abc import ABC, abstractmethod
from dataclasses import dataclass
from types import MappingProxyType
from typing import Mapping, Sequence


@dataclass(frozen=True)
class ScalarPort:
    key: str
    name: str
    unit: str = ""


@dataclass(frozen=True)
class RelationshipDescription:
    provider_id: str
    name: str
    inputs: Sequence[ScalarPort]
    output: ScalarPort


@dataclass(frozen=True)
class InitializationContext:
    instance_id: int


@dataclass(frozen=True)
class EvaluationContext:
    simulation_time: float
    step_size: float


class InputView:
    def __init__(self, values: Mapping[str, float]):
        self._values = MappingProxyType(dict(values))

    def __getitem__(self, key: str) -> float:
        return self._values[key]

    def __len__(self) -> int:
        return len(self._values)


class OutputCollector:
    def __init__(self):
        self._gradient = 0.0

    def add_gradient(self, value: float) -> None:
        self._gradient += float(value)

    @property
    def gradient(self) -> float:
        return self._gradient


class RelationshipProvider(ABC):
    @abstractmethod
    def describe(self) -> RelationshipDescription:
        raise NotImplementedError

    def initialize(self, context: InitializationContext) -> None:
        del context

    @abstractmethod
    def evaluate(self, context: EvaluationContext, inputs: InputView, outputs: OutputCollector) -> None:
        raise NotImplementedError

    def shutdown(self) -> None:
        pass


@dataclass(frozen=True)
class NodeProviderDescription:
    provider_id: str
    name: str
    inputs: Sequence[ScalarPort]
    outputs: Sequence[ScalarPort]


class NodeOutputCollector:
    def __init__(self):
        self._gradients = {}

    def add_gradient(self, key: str, value: float) -> None:
        self._gradients[key] = self._gradients.get(key, 0.0) + float(value)

    @property
    def gradients(self) -> Mapping[str, float]:
        return MappingProxyType(dict(self._gradients))


class NodeProvider(ABC):
    @abstractmethod
    def describe(self) -> NodeProviderDescription:
        raise NotImplementedError

    def initialize(self, context: InitializationContext) -> None:
        del context

    @abstractmethod
    def evaluate(self, context: EvaluationContext, inputs: InputView, outputs: NodeOutputCollector) -> None:
        raise NotImplementedError

    def shutdown(self) -> None:
        pass
# --- end vendored SDK types ---`;

// ---- Programs in the current format (version 2 of the program SDK; docs/proposals/programSdkV2.md, Export parity) ----------------
// What a program declares, read from its source as the SDK's declarations are written: its inputs in declaration order (each key, unit
// and default), its outputs, and whether it keeps memory, has a clock or an initialize() of its own, which code export does not write yet.
const programKey = (attribute) => attribute.replace(/_([a-z0-9])/g, (_match, letter) => letter.toUpperCase());

export function programDeclarations(kind, source) {
    // Comments blanked first: the starter program's own comment shows how to declare an input, and is not one.
    const text = blankComments(String(source ?? ''), kind);
    const declared = { inputs: [], outputs: [], node: false, keepsMemory: false, ownInitialize: false, ownJacobian: false };
    if (kind === 'cpp') {
        declared.node = /:\s*public\s+(?:k|konjugate::sdk::v2)::Node\b/.test(text);
        const ns = '(?:k|konjugate::sdk::v2)::';
        const members = new Map();
        for (const match of text.matchAll(new RegExp(`${ns}(Input|Parameter|Constant|Output)\\s+(\\w+)\\s*\\{\\s*this\\s*,\\s*"([^"]+)"(?:\\s*,\\s*"([^"]*)")?(?:\\s*,\\s*${ns}optional\\(\\s*([^)]+?)\\s*\\))?(?:\\s*,\\s*${ns}dependsOn\\(([^)]*)\\))?`, 'g'))) {
            const port = { key: match[3], unit: match[4] ?? '', ...(match[5] !== undefined ? { default: Number(match[5]) } : {}) };
            if (match[1] !== 'Output') members.set(match[2], match[3]);
            if (match[1] === 'Output' && match[6] !== undefined) port.dependsOn = match[6].split(',').map((name) => name.trim()).filter(Boolean).map((name) => members.get(name) ?? name);
            (match[1] === 'Output' ? declared.outputs : declared.inputs).push(port);
        }
        declared.keepsMemory = new RegExp(`${ns}(Memory|Clock)\\b`).test(text);
        declared.ownInitialize = /\bvoid\s+initialize\s*\(/.test(text);
        declared.ownJacobian = /\bvoid\s+jacobian\s*\(/.test(text);
        declared.clock = new RegExp(`${ns}Clock\\b`).test(text);
    } else {
        declared.node = /^class\s+\w+\s*\(\s*(?:\w+\.)?Node\s*\)/m.test(text);
        const attributes = new Map();
        for (const match of text.matchAll(/^[ \t]+(\w+)\s*=\s*(Input|Parameter|Constant|Output)\(((?:[^()]|\([^()]*\))*)\)/gm)) {
            const argumentsText = match[3];
            const unit = /^\s*(["'])(.*?)\1/.exec(argumentsText)?.[2] ?? /\bunit\s*=\s*(["'])(.*?)\1/.exec(argumentsText)?.[2] ?? '';
            const name = /\bname\s*=\s*(["'])(.*?)\1/.exec(argumentsText)?.[2];
            const fallback = /\bdefault\s*=\s*([-+0-9.eE]+)/.exec(argumentsText)?.[1];
            const port = { key: name ?? programKey(match[1]), unit, ...(fallback !== undefined ? { default: Number(fallback) } : {}) };
            if (match[2] !== 'Output') attributes.set(match[1], port.key);
            const depends = /\bdepends_on\s*=\s*[([]([^)\]]*)[)\]]/.exec(argumentsText)?.[1];
            if (match[2] === 'Output' && depends !== undefined) {
                port.dependsOn = [...depends.matchAll(/(["'])(.*?)\1/g)].map((item) => attributes.get(item[2]) ?? programKey(item[2]));
            }
            (match[2] === 'Output' ? declared.outputs : declared.inputs).push(port);
        }
        declared.keepsMemory = /=\s*(Memory|Random|Clock)\(/.test(text);
        declared.ownInitialize = /^\s+def\s+initialize\s*\(/m.test(text);
        declared.ownJacobian = /^\s+def\s+jacobian\s*\(/m.test(text);
        declared.clock = /=\s*Clock\(/.test(text);
    }
    return declared;
}

// The conversion at a port, exactly as the engine works it out (engine/src/programUnits.cpp): value in `to` = value in `from` x scale +
// offset; a rate never takes an offset. Null when either side has no unit (not checked) or it is the identity; an error when the two are
// different kinds of quantity.
function portConversion(from, to, rate, what) {
    if (!from || !to) return null;
    const source = parseUnit(from);
    const target = parseUnit(to);
    if (!source || !target) throw new LocalizedError('codeExport.unknownUnit', { port: what, unit: !source ? from : to });
    const angle = 7;
    const time = 2;
    const onlyAngle = Math.abs(Math.abs(source.dimensions[angle] - target.dimensions[angle]) - 1) < 1e-12
        && source.dimensions.every((value, index) => index === angle || value === target.dimensions[index]);
    const same = source.dimensions.every((value, index) => value === target.dimensions[index]);
    if (!same && !onlyAngle) throw new LocalizedError('codeExport.unitKinds', { port: what, from, to });
    const cycle = onlyAngle && source.dimensions[time] < 0 ? (source.dimensions[angle] > target.dimensions[angle] ? 1 / (2 * Math.PI) : 2 * Math.PI) : 1;
    const tidy = (value) => (Math.abs(value - Math.round(value)) < 1e-12 * Math.max(1, Math.abs(value)) ? Math.round(value) : value);
    const scale = tidy(source.scale * cycle / target.scale);
    const offset = rate ? 0 : tidy((source.offset - target.offset) / target.scale);
    return scale === 1 && offset === 0 ? null : { scale, offset };
}

const perSecondUnit = (unit) => (!unit ? 'Hz' : /[/*· ]/.test(unit) ? `(${unit})/s` : `${unit}/s`);

// A version 2 program's inputs, in its declaration order, as expressions of the language: each bound one's value converted at the port,
// an unbound one its default; and its output's conversion into the state's unit.
function programCall(task, declared, language, stateUnit, rate) {
    const texts = symbolTexts(task.symbols, language);
    const literal = (value) => doubleLiteral(value);
    const values = declared.inputs.map((port) => {
        if (!task.symbols.has(port.key)) {
            if (port.default === undefined) throw new LocalizedError('codeExport.unboundInput', { input: port.key, entity: task.entity });
            return literal(port.default);
        }
        const conversion = portConversion(task.symbols.get(port.key).unit, port.unit, false, messagePart('codeExport.port.input', { port: port.key, entity: task.entity }));
        const text = texts.get(port.key);
        return conversion ? `(${text}) * ${literal(conversion.scale)} + ${literal(conversion.offset)}` : text;
    });
    const output = portConversion(declared.outputs[0]?.unit, rate ? perSecondUnit(stateUnit) : stateUnit, rate, messagePart('codeExport.port.output', { entity: task.entity }));
    return { values, output: output ? { scale: literal(output.scale), offset: literal(output.offset) } : null };
}

// ---- Programs in the instant system (docs/proposals/algebraicConstraints.md, Code export) ---------------------------------------------
// A program's part of an algebraic state's residual, as engine/src/instantSystem.cpp evaluates it: a term's or a relationship's program at
// the solve's values and time, its output converted into the state's unit (not as a rate) and negated at a relationship's far end; a node's
// program's output onto the state in the residual's unit, unconverted. Its matrix entries by central differences of its value alone
// (constraintRowDerivatives): a term's or a relationship's by each state it binds, in state order, the state moved by cbrt(eps) max(|x|, 1);
// a node's program's by each of its inputs that reads a state (nodeDerivativesAt), the input moved, every residual output's entries then
// written output by output, input by input, where the output reads the input. Entries by states outside the block are left out, as the
// solve leaves them out. `language` 'cpp' or 'python'; the program instances named by `providerInfo`.
export function instantProgramEmitter(model, providerInfo, language) {
    const cpp = language === 'cpp';
    const vector = 'values';
    const time = cpp ? 'instantTime' : 'instant_time';
    const relative = cpp ? 'std::cbrt(std::numeric_limits<double>::epsilon())' : doubleLiteral(Math.cbrt(Number.EPSILON));
    // The part's symbols read from `from` at the solve's time (src/constraintExport.mjs's instantSymbolTexts), as a program's input lists read them.
    const remapped = (part, texts) => new Map([...part.symbols].map(([key, symbol]) => [key, { text: texts.get(key), unit: symbol.unit, comment: symbol.comment }]));
    const refusal = (label, indent) => (cpp
        ? `catch (const konjugate::sdk::v2::OutOfDomain& refusal) { throw InstantPartNonFinite(std::string("${cppText(label)} refused its inputs at t = ") + std::to_string(${time}) + " s: " + refusal.what()); }`
        : [`${indent}except OutOfDomain as refusal:`, `${indent}    raise InstantPartNonFinite(f"${pythonStringContents(label)} refused its inputs at t = {${time}!r} s: {refusal}") from None`]);
    // A term's or a relationship's program's value into `into`, its inputs read from `from`; negated at a relationship's far end with
    // `negated` (the residual negates its parts itself).
    const termLines = (part, from, into, indent, negated = true) => {
        const negate = negated && part.negate;
        const symbols = remapped(part, instantSymbolTexts(part.symbols, language, from, time));
        const info = providerInfo.get(part);
        const label = `The program of the ${part.entityLabel}`; // i18n-ignore: written into the exported code
        if (!part.program) {
            // A program in the older format, at dt 0 as the residual evaluates it.
            const keys = [...symbols.keys()];
            if (!cpp) {
                return [`${indent}outputs = OutputCollector()`,
                    `${indent}${info.instanceVariable}.evaluate(EvaluationContext(${time}, 0.0), InputView({${keys.map((key) => `"${key}": ${symbols.get(key).text}`).join(', ')}}), outputs)`,
                    `${indent}${into} = outputs.gradient`, negate ? `${indent}${into} = -${into}` : null].filter(Boolean);
            }
            return [`${indent}{`,
                `${indent}    const double inputValues[] = { ${keys.map((key) => symbols.get(key).text).join(', ') || '0.0'} };`,
                `${indent}    const std::string_view inputKeys[] = { ${keys.map((key) => `std::string_view("${key}")`).join(', ') || 'std::string_view("")'} };`,
                `${indent}    konjugate::sdk::v1::OutputCollector outputCollector;`,
                `${indent}    ${info.instanceVariable}->evaluate({${time}, 0.0, konjugate::sdk::v1::InputView(inputValues, inputKeys)}, outputCollector);`,
                `${indent}    ${into} = outputCollector.gradient();`,
                negate ? `${indent}    ${into} = -${into};` : null,
                `${indent}}`].filter(Boolean);
        }
        const { values, output } = programCall({ ...part, symbols }, part.program, language, part.outputUnit, false);
        const instance = part.instance ?? info.instanceVariable;
        if (!cpp) {
            return [`${indent}try:`, `${indent}    ${into} = float(${instance}.evaluate(${time}, [${values.join(', ')}]))`, ...refusal(label, indent),
                output ? `${indent}${into} = ${into} * ${output.scale} + ${output.offset}` : null, negate ? `${indent}${into} = -${into}` : null].filter(Boolean);
        }
        return [`${indent}{`,
            values.length ? `${indent}    const double programInputs[] = { ${values.join(', ')} };` : `${indent}    const double* programInputs = nullptr;`,
            `${indent}    try { ${into} = ${instance}.evaluate(${time}, programInputs); }`,
            `${indent}    ${refusal(label, indent)}`,
            output ? `${indent}    ${into} = ${into} * ${output.scale} + ${output.offset};` : null,
            negate ? `${indent}    ${into} = -${into};` : null,
            `${indent}}`].filter(Boolean);
    };
    // A node's program evaluated at its inputs `raw` (in its bindings' order) into `outputs` (a list as long as its outputs).
    const nodeLines = (part, raw, outputs, indent) => {
        const keys = [...part.symbols.keys()];
        const symbols = new Map(keys.map((key, column) => [key, { text: `${raw}[${column}]`, unit: part.symbols.get(key).unit }]));
        const { values } = nodeProgramCall({ ...part.task, program: part.program, symbols }, language);
        const instance = providerInfo.get(part.task).instanceVariable;
        const label = `The program of the ${part.task.entityLabel}`; // i18n-ignore: written into the exported code
        if (!cpp) return [`${indent}try:`, `${indent}    ${outputs} = ${instance}.evaluate(${time}, [${values.join(', ')}])`, ...refusal(label, indent)];
        return [`${indent}{`,
            values.length ? `${indent}    const double programInputs[] = { ${values.join(', ')} };` : `${indent}    const double* programInputs = nullptr;`,
            `${indent}    try { ${instance}.evaluate(${time}, programInputs, ${outputs}.data(), ${part.program.outputs.length}); }`,
            `${indent}    ${refusal(label, indent)}`,
            `${indent}}`];
    };
    const rawLine = (part, indent) => {
        const texts = instantSymbolTexts(part.symbols, language, vector, time);
        const list = [...part.symbols.keys()].map((key) => texts.get(key)).join(', ');
        return cpp ? `${indent}std::vector<double> raw = { ${list} };` : `${indent}raw = [${list}]`;
    };
    const programIndex = (part) => part.program.outputs.findIndex((port) => port.key === part.outputKey);
    // The older-format programs' parts, each held through a solve from its first evaluation in it (HoldingEvaluator in
    // engine/src/instantSystem.cpp); src/constraintExport.mjs declares the held values and clears them as each solve begins.
    const heldIndex = new Map(heldPartsOf(model).map((part, index) => [part, index]));
    const residual = (part, indent) => {
        if (heldIndex.has(part)) {
            const at = heldIndex.get(part);
            const evaluated = termLines(part, vector, 'part', `${indent}    `, false);
            return cpp
                ? [`${indent}if (instantHeldSet[${at}]) {`, `${indent}    part = instantHeld[${at}];`, `${indent}} else {`, ...evaluated,
                    `${indent}    instantHeld[${at}] = part;`, `${indent}    instantHeldSet[${at}] = 1;`, `${indent}}`]
                : [`${indent}if instant_held[${at}] is not None:`, `${indent}    part = instant_held[${at}]`, `${indent}else:`, ...evaluated, `${indent}    instant_held[${at}] = part`];
        }
        if (part.nodeOutput === undefined) return termLines(part, vector, 'part', indent, false);
        return cpp
            ? [`${indent}{`, rawLine(part, `${indent}    `), `${indent}    std::vector<double> programOutputs(${part.program.outputs.length}, 0.0);`,
                ...nodeLines(part, 'raw', 'programOutputs', `${indent}    `), `${indent}    part = programOutputs[${programIndex(part)}];`, `${indent}}`]
            : [rawLine(part, indent), ...nodeLines(part, 'raw', 'program_outputs', indent), `${indent}part = float(program_outputs[${programIndex(part)}])`];
    };
    const push = (row, column, value, indent) => (cpp ? `${indent}out.push_back({${row}, ${column}, ${value}});` : `${indent}out.append((${row}, ${column}, ${value}))`);
    const entries = (block, indent) => {
        const lines = [];
        const rowOf = (stateId) => block.rows.indexOf(model.stateRecord.get(stateId).globalIndex);
        // The terms' and relationships' programs, in the residual nodes' order and their parts' order.
        for (const nodeIndex of block.residualNodes) {
            for (const part of model.nodePlans[nodeIndex].residualParts) {
                // An older-format program's part is held through the solve: a constant to the block's unknowns.
                if (!part.implementation || part.nodeOutput !== undefined || heldIndex.has(part)) continue;
                const row = rowOf(part.outputStateId);
                if (row < 0) continue;
                const bound = [...new Set([...part.symbols.values()].filter((symbol) => symbol.globalIndex !== undefined && !symbol.parameter).map((symbol) => symbol.globalIndex))].sort((a, b) => a - b);
                lines.push(cpp ? `${indent}{   // ${part.entityLabel}` : `${indent}# ${part.entityLabel}`);
                const inner = cpp ? `${indent}    ` : indent;
                lines.push(cpp ? `${inner}std::vector<double> moved = values;` : `${inner}moved = list(values)`);
                for (const state of bound) {
                    const column = block.columnOfState.get(state);
                    if (column === undefined) continue;
                    if (cpp) {
                        lines.push(`${inner}{`, `${inner}    const double value = values[${state}];`, `${inner}    const double step = ${relative} * std::max(std::abs(value), 1.0);`,
                            `${inner}    double plus = 0.0;`, `${inner}    double minus = 0.0;`, `${inner}    moved[${state}] = value + step;`, ...termLines(part, 'moved', 'plus', `${inner}    `),
                            `${inner}    moved[${state}] = value - step;`, ...termLines(part, 'moved', 'minus', `${inner}    `), `${inner}    moved[${state}] = value;`,
                            push(row, column, '(plus - minus) / ((value + step) - (value - step))', `${inner}    `), `${inner}}`);
                    } else {
                        lines.push(`${inner}value = values[${state}]`, `${inner}step = ${relative} * max(abs(value), 1.0)`, `${inner}moved[${state}] = value + step`,
                            ...termLines(part, 'moved', 'plus', inner), `${inner}moved[${state}] = value - step`, ...termLines(part, 'moved', 'minus', inner),
                            `${inner}moved[${state}] = value`, push(row, column, '(plus - minus) / ((value + step) - (value - step))', inner));
                    }
                }
                if (cpp) lines.push(`${indent}}`);
            }
        }
        // The nodes' programs giving parts of these rows, in the residual nodes' order.
        for (const nodeIndex of block.residualNodes) {
            const outputs = model.nodePlans[nodeIndex].residualParts.filter((part) => part.nodeOutput !== undefined).sort((a, b) => a.nodeOutput - b.nodeOutput);
            if (!outputs.length) continue;
            const first = outputs[0];
            const keys = [...first.symbols.keys()];
            const width = keys.length;
            const count = first.program.outputs.length;
            const inner = cpp ? `${indent}    ` : indent;
            lines.push(cpp ? `${indent}{   // ${first.task.entityLabel}` : `${indent}# ${first.task.entityLabel}`, rawLine(first, inner));
            lines.push(cpp ? `${inner}std::vector<double> derivatives(${count * width}, 0.0);` : `${inner}derivatives = [0.0] * ${count * width}`);
            keys.forEach((key, column) => {
                const symbol = first.symbols.get(key);
                if (symbol.globalIndex === undefined || symbol.parameter) return;
                if (cpp) {
                    lines.push(`${inner}{`, `${inner}    const double value = raw[${column}];`, `${inner}    const double step = ${relative} * std::max(std::abs(value), 1.0);`,
                        `${inner}    std::vector<double> plus(${count}, 0.0);`, `${inner}    std::vector<double> minus(${count}, 0.0);`,
                        `${inner}    raw[${column}] = value + step;`, ...nodeLines(first, 'raw', 'plus', `${inner}    `),
                        `${inner}    raw[${column}] = value - step;`, ...nodeLines(first, 'raw', 'minus', `${inner}    `), `${inner}    raw[${column}] = value;`,
                        `${inner}    const double width = (value + step) - (value - step);`,
                        `${inner}    for (std::size_t output = 0; output < ${count}; ++output) derivatives[output * ${width} + ${column}] = (plus[output] - minus[output]) / width;`, `${inner}}`);
                } else {
                    lines.push(`${inner}value = raw[${column}]`, `${inner}step = ${relative} * max(abs(value), 1.0)`, `${inner}raw[${column}] = value + step`,
                        ...nodeLines(first, 'raw', 'plus', inner), `${inner}raw[${column}] = value - step`, ...nodeLines(first, 'raw', 'minus', inner), `${inner}raw[${column}] = value`,
                        `${inner}width = (value + step) - (value - step)`,
                        `${inner}for output in range(${count}): derivatives[output * ${width} + ${column}] = (float(plus[output]) - float(minus[output])) / width`);
                }
            });
            for (const part of outputs) {
                const row = rowOf(part.outputStateId);
                if (row < 0) continue;
                const index = programIndex(part);
                keys.forEach((key, column) => {
                    const symbol = first.symbols.get(key);
                    if (symbol.globalIndex === undefined || symbol.parameter) return;
                    if (part.dependsOn && !part.dependsOn.includes(key)) return;
                    const target = block.columnOfState.get(symbol.globalIndex);
                    if (target === undefined) return;
                    lines.push(push(row, target, `derivatives[${index * width + column}]`, inner));
                });
            }
            if (cpp) lines.push(`${indent}}`);
        }
        return lines;
    };
    return { residual, entries };
}

// ---- Programs that remember, in exported code (docs/codeExport.md, Programs in the current format) ----------------------------------
// Each program is one instance, as the engine keeps it: started before the run with its inputs there (its memory set from its
// declarations, a Random seeded from what it belongs to, initialize() called), evaluated with its memory, advanced after every substep
// that ends (a program with memory and no clock) or at every tick of its clock at the end of a global step, a node's program setting its
// Update states at the update instant; in the engine's order, so the export gives the engine's numbers.

// Every program in the current format once, in the order the engine starts them (ProviderRuntime::initialize): node by node, a node's
// terms (rates, then values), then its own program. The far end of a two-way relationship is the same program, not another. `id`: the
// instance's number, from 1 in that order. A relationship array's program at a node (`array`) is the instances of the node's members it
// is the output end of, rows `from` to `to` of the array's table of starts, numbered from `firstId` (arrayProgramStarts).
export function programEntries(model) {
    const entries = [];
    let next = 1;
    for (const plan of model.nodePlans) {
        // A term's or a relationship's program onto an algebraic state after the node's others, as the engine registers its residual tasks.
        for (const task of [...plan.contributions, ...plan.algebraic, ...(plan.residualParts ?? []).filter((part) => part.nodeOutput === undefined)]) {
            if (!task.program || task.negate) continue;
            if (task.patternLoop) {
                const { from, to } = arrayProgramStarts(task.patternLoop.arrayPlan).segments.get(task.patternLoop.nodePos);
                if (to > from) entries.push({ task, plan, node: false, array: { from, to, firstId: next } });
                next += to - from;
                continue;
            }
            entries.push({ task, plan, node: false, id: next++ });
        }
        if (plan.nodeProvider?.program) entries.push({ task: plan.nodeProvider, plan, node: true, id: next++ });
    }
    return entries;
}

// The far end of a two-way relationship uses the instance of the program it is the far end of; each node's term of an array's program, the
// array's instances.
export function shareProgramInstances(model, providerInfo) {
    const byOwner = new Map();
    for (const { task, array } of programEntries(model)) if (!array) byOwner.set(task.programOwner.id, providerInfo.get(task));
    for (const plan of model.nodePlans) {
        for (const task of [...plan.contributions, ...(plan.residualParts ?? []).filter((part) => part.nodeOutput === undefined)]) {
            if (task.patternLoop?.program) {
                const info = providerInfo.get(task.patternLoop.arrayPlan.programProvider);
                if (!providerInfo.has(task)) providerInfo.set(task, info);
                task.patternLoop.instances = info.instanceVariable;
                continue;
            }
            if (task.program && task.negate && !providerInfo.has(task)) providerInfo.set(task, byOwner.get(task.programOwner.id));
        }
    }
}

// ---- A relationship array's program (docs/relationshipArrays.md): one instance a member, as the expanded model's relationships each have
// one, kept in a list by the member's index among the active members, started, advanced and ticked member by member in the order the
// expanded model's would be; the array's code written once. ----

// The array's members in the order their instances start: node by node in the model's order, each node's members it is the output end
// of, in the pattern's order, as [the node's place, the other end's place, the member's index, its index among the active members]; and
// each node's rows (`segments`, by place).
function arrayProgramStarts(arrayPlan) {
    if (arrayPlan.programStarts) return arrayPlan.programStarts;
    const role = arrayPlan.equationTemplate.outputRole;
    const places = arrayPlan.nodes.map((entry, place) => ({ entry, place })).filter(({ entry }) => entry.enabled)
        .sort((left, right) => left.entry.nodeIndex - right.entry.nodeIndex);
    const rows = [];
    const segments = new Map();
    for (const { place } of places) {
        const from = rows.length;
        for (const [other, member, active, isTarget] of arrayPlan.nodeMembers[place]) {
            if ((isTarget ? 'target' : 'source') === role) rows.push([place, other, member, active]);
        }
        segments.set(place, { from, to: rows.length });
    }
    arrayPlan.programStarts = { rows, segments };
    return arrayPlan.programStarts;
}

const arrayProgramPrefix = (arrayIndex, language) => (language === 'python' ? `array_program_${arrayIndex}` : `arrayProgram${arrayIndex}`);

// A member of an array's program as a term of its own (what the expanded model's relationship is at `ownEnd`): its inputs read through the
// array's tables (`fields`: the other end's place, the member's index and its index among the active members, as expressions), its
// instance the member's.
function arrayMemberTask(task, language, fields, ownEnd, instance = `${task.patternLoop.instances}[${fields.active}]`) {
    const loop = task.patternLoop;
    const arrayPlan = loop.arrayPlan;
    const otherEnd = ownEnd === 'target' ? 'source' : 'target';
    const texts = patternSymbolTexts(loop.symbols, language, {
        arrayIndex: loop.arrayIndex, vector: 'snapshot', endVars: { [ownEnd]: String(loop.nodePos), [otherEnd]: fields.other }, memberVar: fields.member,
        activeVar: fields.active, ownNode: { end: ownEnd, nodePos: loop.nodePos }, doubleLiteral, prefix: arrayProgramPrefix(loop.arrayIndex, language)
    });
    const symbols = new Map([...loop.symbols].map(([key, value]) => {
        // A column an FMU keeps (each member's own parameter, an FMI variable) is read where the FMU holds it.
        const own = value.kind === 'perMemberParam' ? arrayPlan.perMemberColumns[value.colIndex].own : null;
        return [key, { text: own ? `${own.storage}[${fields.member}]` : texts.get(key), unit: value.unit ?? '', comment: value.comment ?? value.parameter?.symbol ?? key }];
    }));
    return { ...task, symbols, negate: ownEnd !== loop.outputRole, patternLoop: null, instance };
}

// The lines `body` writes for each instance an entry of programEntries stands for, body(task, instance, id, owner): the task, its instance,
// and its number, what it belongs to (text, a C++ const char* or a Python str) and that one's id, as expressions; an array's, inside a loop
// over its rows of the array's table of starts, at `indent`, the body's lines indented once more.
function programInstanceLines(entry, providerInfo, language, indent, body) {
    const py = language === 'python';
    if (!entry.array) {
        const owner = entry.task.programOwner;
        return body(entry.task, providerInfo.get(entry.task).instanceVariable, String(entry.id),
            { text: `"${py ? pythonStringContents(owner.text) : cppText(owner.text)}"`, id: String(owner.id), seed: String(owner.seed) });
    }
    const { from, to, firstId } = entry.array;
    const loop = entry.task.patternLoop;
    const prefix = arrayProgramPrefix(loop.arrayIndex, language);
    const [k, row, instance] = py ? ['array_at', 'array_row', 'array_instance'] : ['arrayAt', 'arrayRow', 'arrayInstance'];
    const field = (index) => `${row}[${index}]`;
    const member = arrayMemberTask(entry.task, language, { other: field(1), member: field(2), active: field(3) }, loop.outputRole, instance);
    const ids = loop.arrayPlan.memberIds;
    const ownerId = Array.isArray(ids.list) ? `${prefix}_ids[${field(2)}]`
        : py ? `${ids.first} + ${ids.step} * ${field(2)}` : `static_cast<std::uint64_t>(${ids.first}LL + ${ids.step}LL * static_cast<long long>(${field(2)}))`;
    const owner = { text: py ? `${prefix}_owners[${field(3)}]` : `${prefix}_owners[${field(3)}].c_str()`, id: ownerId, seed: String(entry.task.programOwner.seed) };
    const lines = body(member, instance, `${firstId - from} + ${k}`, owner).flatMap((line) => line.split('\n')).map((line) => `    ${line}`);
    return py
        ? [`${indent}for ${k} in range(${from}, ${to}):`, `${indent}    ${row} = ${prefix}_starts[4 * ${k}:4 * ${k} + 4]`,
            `${indent}    ${instance} = ${loop.instances}[${row}[3]]`, ...lines]
        : [`${indent}for (std::size_t ${k} = ${from}; ${k} < ${to}; ++${k}) {`, `${indent}    const std::size_t* const ${row} = ${prefix}_starts + 4 * ${k};`,
            `${indent}    ProgramInstance& ${instance} = ${loop.instances}[${row}[3]];`, ...lines, `${indent}}`];
}

// At the file's scope, for an array's program: its tables (its states' places, its columns of values, its table of starts, its members'
// ids where they are listed), each member's owner text ("relationship <source> → <target>", as the expanded model's), and in C++ its
// instances' list's declaration is the caller's.
export function arrayProgramTableLines(provider, language) {
    const loop = provider.patternLoop;
    if (!loop?.program) return [];
    const arrayPlan = loop.arrayPlan;
    const py = language === 'python';
    const prefix = arrayProgramPrefix(loop.arrayIndex, language);
    const rowsOf = (values, width) => {
        const rows = [];
        for (let at = 0; at < values.length; at += width) rows.push(values.slice(at, at + width).join(', ')); // i18n-ignore: values in the generated code
        return rows;
    };
    const table = (name, values, type) => (py
        ? [`${name} = (`, ...rowsOf(values, 32).map((row) => `    ${row},`), ')']
        : [`static const ${type} ${name}[${Math.max(values.length, 1)}] = {`, ...rowsOf(values.length ? values : ['0'], 32).map((row, at, all) => `    ${row}${at < all.length - 1 ? ',' : ''}`), '};']);
    const { rows } = arrayProgramStarts(arrayPlan);
    const names = arrayPlan.nodes.map((entry) => entry.node?.name ?? '');
    const quoted = names.map((name) => `"${py ? pythonStringContents(name) : cppText(name)}"`);
    const role = loop.outputRole;
    const lines = [`${py ? '#' : '//'} The program of the relationship array ${arrayPlan.id}: its tables, at the file's scope, read wherever its members are.`];
    arrayPlan.stateTables.forEach((values, index) => lines.push(...table(`${prefix}_s_${index}`, values.map((value) => (value < 0 ? 0 : value)), 'std::size_t')));
    arrayPlan.perMemberColumns.forEach((column, index) => {
        // A place that is no member (detached, or a hole) holds no value, and is never read: written 0.
        if (!column.own) lines.push(...table(`${prefix}_p_${index}`, column.values.map((value) => doubleLiteral(value ?? 0)), 'double'));
    });
    lines.push(...table(`${prefix}_starts`, rows.flat(), 'std::size_t'));
    if (Array.isArray(arrayPlan.memberIds.list)) lines.push(...table(`${prefix}_ids`, arrayPlan.memberIds.list, 'std::uint64_t'));
    lines.push(...table(`${prefix}_nodeNames`.replace('nodeNames', py ? 'node_names' : 'nodeNames'), quoted, 'char* const'));
    const nodeNames = `${prefix}_${py ? 'node_names' : 'nodeNames'}`;
    const ends = role === 'target' ? ['row[1]', 'row[0]'] : ['row[0]', 'row[1]'];
    if (py) {
        lines.push(`${prefix}_owners = [""] * ${arrayPlan.activeCount}`,
            `for row in zip(*[iter(${prefix}_starts)] * 4):`,
            `    ${prefix}_owners[row[3]] = f"relationship {${nodeNames}[${ends[0]}]} → {${nodeNames}[${ends[1]}]}"`);
    } else {
        lines.push(`static const std::vector<std::string> ${prefix}_owners = [] {`,
            `    std::vector<std::string> owners(${arrayPlan.activeCount});`,
            `    for (std::size_t at = 0; at < ${rows.length}; ++at) {`,
            `        const std::size_t* const row = ${prefix}_starts + 4 * at;`,
            `        owners[row[3]] = std::string("relationship ") + ${nodeNames}[${ends[0]}] + " → " + ${nodeNames}[${ends[1]}];`,
            '    }',
            '    return owners;',
            '}();');
    }
    return lines;
}

// The states the update phase sets (Update states): read at their values from the step's start by the programs' ticks and Updates, as
// the engine reads them before its update phase.
export function updateStateIndexes(model) {
    const indexes = new Set();
    for (const plan of model.nodePlans) {
        for (const task of plan.algebraic) indexes.add(model.stateRecord.get(task.outputStateId).globalIndex);
        if (plan.nodeProvider?.program) for (const output of plan.nodeProvider.outputs) if (output.setsValue) indexes.add(output.globalIndex);
    }
    return [...indexes].sort((left, right) => left - right);
}

// Whether any program in the current format keeps memory, has a clock or sets an Update: the export then runs node by node in one thread.
function programsRemember(model) {
    return programEntries(model).some(({ task, node }) => task.program.keepsMemory || task.program.ownInitialize || node);
}

// A node program's inputs (programCall's) and each of its outputs' conversion into its state's unit.
function nodeProgramCall(task, language) {
    const { values } = programCall(task, task.program, language, '', false);
    const outputs = task.outputs.map((output) => {
        const index = task.program.outputs.findIndex((port) => port.key === output.key);
        if (index < 0) throw new LocalizedError('codeExport.noOutput', { entity: task.entity, output: output.key });
        const rate = !output.setsValue;
        // An output onto an algebraic state is a part of its residual, in the residual's unit: never converted.
        const conversion = output.residual ? null : portConversion(task.program.outputs[index].unit, rate ? perSecondUnit(output.unit) : output.unit, rate,
            messagePart('codeExport.port.namedOutput', { port: output.key, entity: task.entity }));
        return { ...output, index, conversion: conversion ? { scale: doubleLiteral(conversion.scale), offset: doubleLiteral(conversion.offset) } : null };
    });
    return { values, outputs };
}

const boundFlags = (task) => task.program.inputs.map((port) => (task.symbols.has(port.key) ? 1 : 0));

export const programRuntimeCpp = `// A program in the current format as the engine keeps it: the program, its memory in whole 8-byte slots, which of its inputs are
// bound, its clock's period and whether advance() has been called yet.
struct ProgramInstance {
    std::unique_ptr<konjugate::sdk::v2::Program> program;
    std::vector<std::byte> memory;
    std::vector<unsigned char> bound;
    double clockPeriod = 0;
    bool advanced = false;
    // Before the run, with every input's value at its start: memory from its declarations, a Random seeded from what the program
    // belongs to (ownerId) and its seed, then initialize().
    void start(std::uint64_t instanceId, const char* owner, std::uint64_t ownerId, std::uint64_t seed, const double* values) {
        const auto& registry = program->registry();
        memory.assign(std::max<std::size_t>(registry.memorySize, 8), std::byte{0});
        for (const auto& field : registry.memory) {
            std::memcpy(memory.data() + field.offset, field.initial.data(), field.initial.size());
            if (field.type == konjugate::sdk::v2::detail::MemoryType::random) {
                konjugate::sdk::v2::seedRandom(memory.data(), field.offset, konjugate::sdk::v2::randomSeed(ownerId, seed, field.name));
            }
        }
        konjugate::sdk::v2::Setup setup{instanceId, owner, 0.0, values};
        konjugate::sdk::v2::MemoryWriter writer(memory.data());
        program->initialize(setup, writer);
        clockPeriod = registry.clockConstant ? values[*registry.clockConstant] : registry.clockPeriod;
    }
    // advance() after every step for a program with memory and no clock; at its clock's ticks for one with a clock.
    [[nodiscard]] bool advancesEachStep() const { return program->registry().memorySize > 0 && clockPeriod == 0; }
    [[nodiscard]] bool ticksAt(double time) const {
        if (!(clockPeriod > 0)) return false;
        const double ticks = time / clockPeriod;
        const double whole = std::round(ticks);
        return std::abs(ticks - whole) <= 1e-9 * std::max(1.0, std::abs(whole));
    }
    [[nodiscard]] konjugate::sdk::v2::Inputs inputs(const double* values) const { return {values, memory.data(), bound.data()}; }
    [[nodiscard]] double evaluate(double time, const double* values) const {
        return static_cast<const konjugate::sdk::v2::Relationship&>(*program).evaluate(time, inputs(values));
    }
    void evaluate(double time, const double* values, double* outputs, std::size_t count) const {
        std::fill(outputs, outputs + count, std::numeric_limits<double>::quiet_NaN());
        konjugate::sdk::v2::Outputs written(outputs);
        static_cast<const konjugate::sdk::v2::Node&>(*program).evaluate(time, inputs(values), written);
    }
    void advance(double time, double size, const double* values) {
        konjugate::sdk::v2::MemoryWriter writer(memory.data());
        program->advance(konjugate::sdk::v2::Step{time, size, !advanced}, inputs(values), writer);
        advanced = true;
    }
};

// A whole-model method's events (its switching conditions, or none) with the programs advanced after every step it accepts: whether
// their memory changed, so the next step's first stage is evaluated again. A step rejected, or taken again to land on an event, never
// reaches accepted().
template <typename Inner, typename Accepted>
struct ProgramStepEvents {
    Inner& inner;
    Accepted onAccepted;
    const std::vector<double>& latches = latchesFor(inner);
    static const std::vector<double>& latchesFor(const Inner& events) {
        if constexpr (requires { events.latches; }) return events.latches;
        else {
            static const std::vector<double> none;
            return none;
        }
    }
    bool active() const { return inner.active(); }
    void beginStep(double time, const std::vector<double>& states) { inner.beginStep(time, states); }
    template <typename At>
    bool locate(double from, double to, At&& at, double& when) { return inner.locate(from, to, std::forward<At>(at), when); }
    void fire(double time) { inner.fire(time); }
    bool accepted(double time, double step, const std::vector<double>& states) { return onAccepted(time, step, states); }
};
`;

export const programRuntimePython = `class ProgramInstance:
    """A program in the current format as the engine keeps it: the program, its memory, its clock's period and whether advance() has
    been called yet."""

    def __init__(self, program_class):
        self.program = program_class()
        self.description = describe(program_class)
        self.store = None
        self.clock_period = 0.0
        self.advanced = False

    def start(self, instance_id, owner, owner_id, seed, values):
        """Before the run, with every input's value at its start: memory from its declarations, a Random seeded from what the program
        belongs to (owner_id) and its seed, then initialize()."""
        description = self.description
        self.store = description.initial_memory(owner_id, seed)
        constants = {port.attribute: values[port.index] for port in description.inputs}
        self.program.initialize(Setup(instance_id, owner, 0.0, constants), description.writer(self.store))
        _freeze(self.program)
        clock = description.clock
        if clock is not None:
            period = clock.period
            self.clock_period = values[period.index] if getattr(period, "index", None) is not None else float(period)

    def advances_each_step(self):
        return self.description.memory_size > 0 and self.clock_period == 0.0

    def ticks_at(self, time):
        if not self.clock_period > 0:
            return False
        ticks = time / self.clock_period
        whole = round(ticks)
        return abs(ticks - whole) <= 1e-9 * max(1.0, abs(whole))

    def evaluate(self, time, values):
        return self.program.evaluate(time, self.description.view(values, self.store))

    def advance(self, time, size, values):
        self.program.advance(Step(time, size, not self.advanced), self.description.view(values, self.store), self.description.writer(self.store))
        self.advanced = True

    def memory(self):
        return self.description.pack(self.store)


class ProgramStepEvents:
    """A whole-model method's events (its switching conditions, or none) with the programs advanced after every step it accepts:
    whether their memory changed. A step rejected, or taken again to land on an event, never reaches accepted()."""

    def __init__(self, inner, on_accepted):
        self.inner = inner
        self.on_accepted = on_accepted

    @property
    def latches(self):
        return getattr(self.inner, "latches", None)

    def active(self):
        return self.inner is not None and self.inner.active()

    def begin_step(self, time, states):
        self.inner.begin_step(time, states)

    def locate(self, from_time, to_time, at):
        return self.inner.locate(from_time, to_time, at)

    def fire(self, time):
        self.inner.fire(time)

    def accepted(self, time, step, states):
        return self.on_accepted(time, step, states)
`;

// The lines that give a program's inputs at an instant other than the one its call site reads at: `time` the instant's expression, the
// node's states and the snapshot from `states`, a vector of every state (C++), or a list (Python).
function cppProgramScope(plan, model, states, time) {
    return [
        `                [[maybe_unused]] const std::vector<double>& snapshot = ${states};`,
        `                [[maybe_unused]] double state[${plan.node.states.length}] = { ${plan.node.states.map((state) => `${states}[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')} };`,
        `                [[maybe_unused]] const double stepTime = ${time};`,
        '                [[maybe_unused]] const double algebraicTime = stepTime;'
    ];
}

function pythonProgramScope(plan, model, states, time) {
    return [
        `        snapshot = ${states}`,
        `        state = [${plan.node.states.map((state) => `${states}[${model.stateRecord.get(state.id).globalIndex}]`).join(', ')}]`,
        `        step_time = ${time}`,
        '        algebraic_time = step_time'
    ];
}

const programValues = (task, language) => (task.outputs && task.program.node ? nodeProgramCall(task, language).values : programCall(task, task.program, language, '', false).values);

// Every program started, with its inputs at the run's start (`time`, an FMU's start time), from the initial states: before anything evaluates it.
export function cppProgramStartLines(model, providerInfo, states = 'globalState', time = '0.0') {
    return programEntries(model).map((entry) => [
        `    // Start: the program of the ${entry.task.entityLabel}`,
        ...programInstanceLines(entry, providerInfo, 'cpp', '    ', (task, instance, id, owner) => {
            const values = programValues(task, 'cpp');
            return [
                '    {',
                ...cppProgramScope(entry.plan, model, states, time).map((line) => line.slice(8)),
                `        ${instance}.bound = { ${boundFlags(task).join(', ') || ''} };`,
                values.length ? `        const double programInputs[] = { ${values.join(', ')} };` : '        const double* programInputs = nullptr;',
                `        ${instance}.start(${id}, ${owner.text}, ${owner.id}, ${owner.seed}, programInputs);`,
                '    }'
            ];
        })
    ].join('\n')).join('\n');
}

function pythonProgramStartLines(model, providerInfo) {
    return programEntries(model).map((entry) => [
        `    # Start: the program of the ${entry.task.entityLabel}`,
        ...programInstanceLines(entry, providerInfo, 'python', '    ', (task, instance, id, owner) => [
            ...pythonProgramScope(entry.plan, model, 'global_state', '0.0').map((line) => line.slice(4)),
            `    ${instance}.start(${id}, ${owner.text}, ${owner.id}, ${owner.seed}, [${programValues(task, 'python').join(', ')}])`
        ])
    ].join('\n')).join('\n');
}

// advance() for a node's programs with memory and no clock, after a substep, at its end, with the states it reached (C++, inside the
// substep loop, after the states are updated).
export function cppProgramAdvanceLines(plan, providerInfo, model) {
    const entries = programEntries(model).filter((entry) => entry.plan === plan);
    if (!entries.length) return [];
    return [
        '            {',
        '                [[maybe_unused]] const double stepTime = currentTime + (substep + 1) * nodeTimeStep;',
        '                [[maybe_unused]] const double algebraicTime = stepTime;',
        ...entries.map((entry) => programInstanceLines(entry, providerInfo, 'cpp', '                ', (task, instance) => {
            const values = programValues(task, 'cpp');
            return [
                `                if (${instance}.advancesEachStep()) {`,
                values.length ? `                    const double programInputs[] = { ${values.join(', ')} };` : '                    const double* programInputs = nullptr;',
                `                    ${instance}.advance(stepTime, nodeTimeStep, programInputs);`,
                '                }'
            ];
        }).join('\n')),
        '            }'
    ];
}

function pythonProgramAdvanceLines(plan, providerInfo, model) {
    const entries = programEntries(model).filter((entry) => entry.plan === plan);
    if (!entries.length) return [];
    return [
        '        step_time = current_time + (substep + 1) * node_time_step',
        '        algebraic_time = step_time',
        ...entries.map((entry) => programInstanceLines(entry, providerInfo, 'python', '        ', (task, instance) => [
            `        if ${instance}.advances_each_step():`,
            `            ${instance}.advance(step_time, node_time_step, [${programValues(task, 'python').join(', ')}])`
        ]).join('\n'))
    ];
}

// A node's program at a substep: its rate outputs added to their states' derivatives (its Update outputs are set at the update instant).
export function emitCppNodeProgram(task, info, rejection = 'std::runtime_error') {
    const { values, outputs } = nodeProgramCall(task, 'cpp');
    const count = task.program.outputs.length;
    const label = cppText(`The program of the ${task.entityLabel}`); // i18n-ignore: written into the exported code
    return [
        '            {',
        ...commentLines(task.symbols, '                ', '//'),
        values.length ? `                const double programInputs[] = { ${values.join(', ')} };` : '                const double* programInputs = nullptr;',
        `                double programOutputs[${count}];`,
        `                try { ${info.instanceVariable}.evaluate(stepTime, programInputs, programOutputs, ${count}); }`,
        `                catch (const konjugate::sdk::v2::OutOfDomain& refusal) { throw ${rejection}(std::string("${label} refused its inputs at t = ") + std::to_string(stepTime) + " s: " + refusal.what()); }`,
        ...outputs.filter((output) => !output.setsValue && !output.residual).flatMap((output) => [
            `                const double output${output.index} = ${output.conversion ? `programOutputs[${output.index}] * ${output.conversion.scale} + ${output.conversion.offset}` : `programOutputs[${output.index}]`};`,
            `                if (!std::isfinite(output${output.index})) throw ${rejection}("${label} gave a value for '${output.key}' that is not a finite number.");`,
            `                derivative[${output.localIndex}] += output${output.index};`
        ]),
        '            }'
    ].join('\n');
}

function emitPythonNodeProgram(task, info, rejection = 'RuntimeError') {
    const { values, outputs } = nodeProgramCall(task, 'python');
    const label = pythonStringContents(`The program of the ${task.entityLabel}`); // i18n-ignore: written into the exported code
    return [
        ...commentLines(task.symbols, '        ', '#'),
        '        try:',
        `            program_outputs = ${info.instanceVariable}.evaluate(step_time, [${values.join(', ')}])`,
        '        except OutOfDomain as refusal:',
        `            raise ${rejection}(f"${label} refused its inputs at t = {step_time!r} s: {refusal}") from None`,
        ...outputs.filter((output) => !output.setsValue && !output.residual).flatMap((output) => [
            `        output_value = ${output.conversion ? `float(program_outputs[${output.index}]) * ${output.conversion.scale} + ${output.conversion.offset}` : `float(program_outputs[${output.index}])`}`,
            `        if not math.isfinite(output_value): raise ${rejection}("${label} gave a value for '${output.key}' that is not a finite number.")`,
            `        derivative[${output.localIndex}] += output_value`
        ])
    ].join('\n');
}

// At an instant every node has reached (the run's start, or a global step's end): every clock that ticks there, then every node
// program's Update outputs, both reading the states before the update phase: `read` (C++ vector, Python list) built by the caller.
// `tickTime`, the time a clock's ticks are counted in: the run's own (an FMU started at a time other than 0 counts from its start).
export function cppProgramInstantLines(model, providerInfo, time, trackTicks = false, states = 'globalState', tickTime = time) {
    const lines = [];
    for (const entry of programEntries(model)) {
        lines.push(...programInstanceLines(entry, providerInfo, 'cpp', '            ', (task, instance) => {
            const values = programValues(task, 'cpp');
            return [
                `            if (${instance}.ticksAt(${tickTime})) {`,
                ...cppProgramScope(entry.plan, model, 'read', time),
                values.length ? `                const double programInputs[] = { ${values.join(', ')} };` : '                const double* programInputs = nullptr;',
                trackTicks ? `                const auto before = ${instance}.memory;` : '',
                `                ${instance}.advance(stepTime, ${instance}.clockPeriod, programInputs);`,
                // BDF's table starts again at the next global step where a tick changed memory, as the engine starts it.
                trackTicks ? `                if (${instance}.memory != before) programMemoryTicked = true;` : '',
                '            }'
            ].filter(Boolean);
        }));
    }
    for (const { task, plan, node } of programEntries(model)) {
        if (!node || !task.outputs.some((output) => output.setsValue)) continue;
        const info = providerInfo.get(task);
        const { values, outputs } = nodeProgramCall(task, 'cpp');
        const count = task.program.outputs.length;
        lines.push(
            '            {',
            ...cppProgramScope(plan, model, 'read', time),
            values.length ? `                const double programInputs[] = { ${values.join(', ')} };` : '                const double* programInputs = nullptr;',
            `                double programOutputs[${count}];`,
            `                ${info.instanceVariable}.evaluate(stepTime, programInputs, programOutputs, ${count});`,
            ...outputs.filter((output) => output.setsValue).flatMap((output) => [
                `                const double output${output.index} = ${output.conversion ? `programOutputs[${output.index}] * ${output.conversion.scale} + ${output.conversion.offset}` : `programOutputs[${output.index}]`};`,
                `                if (!std::isfinite(output${output.index})) throw std::runtime_error("The program of the ${cppText(task.entityLabel)} gave a value for '${output.key}' that is not a finite number.");`,
                `                ${states}[${output.globalIndex}] = output${output.index};`
            ]),
            '            }'
        );
    }
    return lines;
}

function pythonProgramInstantLines(model, providerInfo, time, trackTicks = false) {
    const lines = [];
    for (const entry of programEntries(model)) {
        lines.push(...programInstanceLines(entry, providerInfo, 'python', '    ', (task, instance) => [
            `    if ${instance}.ticks_at(${time}):`,
            ...pythonProgramScope(entry.plan, model, 'read', time),
            ...(trackTicks ? [`        before = ${instance}.memory()`] : []),
            `        ${instance}.advance(step_time, ${instance}.clock_period, [${programValues(task, 'python').join(', ')}])`,
            ...(trackTicks ? [`        if ${instance}.memory() != before:`, '            program_memory_ticked = True'] : [])
        ]));
    }
    for (const { task, plan, node } of programEntries(model)) {
        if (!node || !task.outputs.some((output) => output.setsValue)) continue;
        const info = providerInfo.get(task);
        const { values, outputs } = nodeProgramCall(task, 'python');
        lines.push(
            ...pythonProgramScope(plan, model, 'read', time).map((line) => line.slice(4)),
            `    program_outputs = ${info.instanceVariable}.evaluate(step_time, [${values.join(', ')}])`,
            ...outputs.filter((output) => output.setsValue).flatMap((output) => [
                `    output_value = ${output.conversion ? `float(program_outputs[${output.index}]) * ${output.conversion.scale} + ${output.conversion.offset}` : `float(program_outputs[${output.index}])`}`,
                `    if not math.isfinite(output_value): raise RuntimeError("The program of the ${pythonStringContents(task.entityLabel)} gave a value for '${output.key}' that is not a finite number.")`,
                `    global_state[${output.globalIndex}] = output_value`
            ])
        );
    }
    return lines;
}

// The programs started, then their first tick and Update values, from the initial states (before the run's Updates are settled), as
// the engine starts a run (Simulation::startPrograms).
function cppProgramStartAndInstant(model, providerInfo) {
    if (!programEntries(model).length) return [];
    const instant = cppProgramInstantLines(model, providerInfo, '0.0').filter(Boolean);
    return [
        cppProgramStartLines(model, providerInfo),
        ...(instant.length ? ['    // The programs\' clocks\' first tick, then their values into Update states.', '    {', '        const std::vector<double> read = globalState;', ...instant.map((line) => line.slice(4)), '    }'] : [])
    ];
}

// At a global step's end, before its row: the clocks that tick, then the programs' values into Update states, reading the states as the
// engine's update phase reads them (Rate states at the step's end, Update states at its start).
function cppProgramStepEndLines(model, providerInfo, trackTicks = false) {
    const instant = cppProgramInstantLines(model, providerInfo, '(step + 1) * globalTimeStep', trackTicks).filter(Boolean);
    if (!instant.length) return [];
    return [
        '        {',
        '            std::vector<double> read = globalState;',
        ...updateStateIndexes(model).map((index) => `            read[${index}] = snapshot[${index}];`),
        ...instant,
        '        }'
    ];
}

function pythonProgramStartAndInstant(model, providerInfo) {
    if (!programEntries(model).length) return [];
    const instant = pythonProgramInstantLines(model, providerInfo, '0.0');
    return [
        pythonProgramStartLines(model, providerInfo),
        ...(instant.length ? ["    # The programs' clocks' first tick, then their values into Update states.", '    read = list(global_state)', ...instant] : [])
    ];
}

function pythonProgramStepEndLines(model, providerInfo, trackTicks = false) {
    const instant = pythonProgramInstantLines(model, providerInfo, '(step + 1) * global_time_step', trackTicks);
    if (!instant.length) return [];
    return [
        '        # The clocks that tick at the step\'s end, then the programs\' values into Update states, reading the states as the update phase does.',
        '        read = list(global_state)',
        ...updateStateIndexes(model).map((index) => `        read[${index}] = snapshot[${index}]`),
        ...instant.map((line) => `    ${line}`)
    ];
}

const cppText = (text) => text.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// A term written as a program in the current format, at a stage: evaluated there with its memory, as an equation is (it is pure by its
// shape). A refusal (OutOfDomain) or a value that is not a finite number rejects the step under Adaptive and Stiff (`rejection`, the
// methods' StageRejected), and stops the run under Runge–Kutta 4.
function emitCppStageProgramContribution(contribution, info, rejection) {
    const { values, output } = programCall(contribution, contribution.program, 'cpp', contribution.outputUnit, true);
    const label = cppText(`The program of the ${contribution.entityLabel}`); // i18n-ignore: written into the exported code
    return [
        '        {',
        ...commentLines(contribution.symbols, '            ', '//'),
        values.length ? `            const double programInputs[] = { ${values.join(', ')} };` : '            const double* programInputs = nullptr;',
        '            double contributionValue = 0;',
        `            try { contributionValue = ${contribution.instance ?? info.instanceVariable}.evaluate(stepTime, programInputs); }`,
        `            catch (const konjugate::sdk::v2::OutOfDomain& refusal) { throw ${rejection}(std::string("${label} refused its inputs at t = ") + std::to_string(stepTime) + " s: " + refusal.what()); }`,
        `            if (!std::isfinite(contributionValue)) throw ${rejection}("${label} gave a value that is not a finite number.");`,
        output ? `            contributionValue = contributionValue * ${output.scale} + ${output.offset};` : '',
        contribution.negate ? '            contributionValue = -contributionValue;' : '',
        `            derivative[${contribution.outputLocalIndex}] += contributionValue;`,
        '        }'
    ].filter(Boolean).join('\n');
}

function emitPythonStageProgramContribution(contribution, info, rejection) {
    const { values, output } = programCall(contribution, contribution.program, 'python', contribution.outputUnit, true);
    const label = pythonStringContents(`The program of the ${contribution.entityLabel}`); // i18n-ignore: written into the exported code
    return [
        ...commentLines(contribution.symbols, '        ', '#'),
        '        try:',
        `            contribution_value = float(${contribution.instance ?? info.instanceVariable}.evaluate(step_time, [${values.join(', ')}]))`,
        '        except OutOfDomain as refusal:',
        `            raise ${rejection}(f"${label} refused its inputs at t = {step_time!r} s: {refusal}") from None`,
        `        if not math.isfinite(contribution_value): raise ${rejection}("${label} gave a value that is not a finite number.")`,
        output ? `        contribution_value = contribution_value * ${output.scale} + ${output.offset}` : '',
        contribution.negate ? '        contribution_value = -contribution_value' : '',
        `        derivative[${contribution.outputLocalIndex}] += contribution_value`
    ].filter(Boolean).join('\n');
}

// advance() for every program with memory and no clock after a step a whole-model method accepted, at its end, reading the states it
// reached; whether any program's memory changed (as the engine's advanceProgramsAfter).
function cppAdvanceProgramsLambda(model, providerInfo) {
    return [
        '    const auto advancePrograms = [&](double time, double size, const std::vector<double>& reached) {',
        '        bool changed = false;',
        ...programEntries(model).map((entry) => programInstanceLines(entry, providerInfo, 'cpp', '        ', (task, instance) => {
            const values = programValues(task, 'cpp');
            return [
                `        if (${instance}.advancesEachStep()) {`,
                `            const auto before = ${instance}.memory;`,
                ...cppProgramScope(entry.plan, model, 'reached', 'time').map((line) => line.slice(4)),
                values.length ? `            const double programInputs[] = { ${values.join(', ')} };` : '            const double* programInputs = nullptr;',
                `            ${instance}.advance(stepTime, size, programInputs);`,
                `            changed = changed || ${instance}.memory != before;`,
                '        }'
            ];
        }).join('\n')),
        '        return changed;',
        '    };',
        `    const bool programsAdvanceEachStep = ${programEntries(model).map(({ task, array }) => {
            const instance = providerInfo.get(task).instanceVariable;
            return array ? `std::any_of(${instance}.begin(), ${instance}.end(), [](const ProgramInstance& instance) { return instance.advancesEachStep(); })` : `${instance}.advancesEachStep()`;
        }).join(' || ')};`
    ];
}

function pythonAdvanceProgramsLines(model, providerInfo) {
    return [
        '    def advance_programs(time, size, reached):',
        '        changed = False',
        ...programEntries(model).map((entry) => programInstanceLines(entry, providerInfo, 'python', '        ', (task, instance) => [
            `        if ${instance}.advances_each_step():`,
            `            before = ${instance}.memory()`,
            ...pythonProgramScope(entry.plan, model, 'reached', 'time').map((line) => `    ${line}`),
            `            ${instance}.advance(step_time, size, [${programValues(task, 'python').join(', ')}])`,
            `            changed = changed or ${instance}.memory() != before`
        ]).join('\n')),
        '        return changed',
        '',
        `    programs_advance_each_step = ${programEntries(model).map(({ task, array }) => {
            const instance = providerInfo.get(task).instanceVariable;
            return array ? `any(instance.advances_each_step() for instance in ${instance})` : `${instance}.advances_each_step()`;
        }).join(' or ')}`
    ];
}
