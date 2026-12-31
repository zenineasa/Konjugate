/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The instant system as code export writes it (docs/proposals/algebraicConstraints.md, Code export, FMU export and SSP export): the
// algebraic states (balances, `kind: "algebraic"`) and found states (`kind: "found"`) of a model, the conditions that find the found states
// kept on them, and the Newton blocks the engine solves them in, worked out from the model code export builds (buildModel) exactly as
// engine/src/conditionPlan.cpp and engine/src/instantSystem.cpp work them out from the engine's plan: the same matching, the same blocks in
// the same order, each block's rows and unknowns in the same order, each row's parts summed in the same order and its matrix's entries
// (every part differentiated by every binding it uses, src/expressionDerivative.mjs) listed in the same order. The exported program solves
// each block with engine/include/konjugate/integrators/instantSolve.hpp (or its Python port), so it finds the values the engine finds.
// No DOM and no strings shown to people.

import { differentiateNode, plusNode, productNode, simplifiedNode } from './expressionDerivative.mjs';
import { LocalizedError } from './i18n.mjs';
import { programSourceVersion } from './providerTemplate.mjs';

const none = -1;
// codeExport.mjs's compileExpressionNode, given by the caller (which imports this module).
let compileNode = null;

// Kuhn's augmenting paths, equation by equation, each trying its candidates in order (maximumMatching in engine/src/instantSystem.cpp and the
// matching in conditionPlan.cpp, which are the same).
function maximumMatching(candidates, unknowns) {
    const ofEquation = new Array(candidates.length).fill(none);
    const ofUnknown = new Array(unknowns).fill(none);
    let visited = [];
    const augment = (equation) => {
        for (const unknown of candidates[equation]) {
            if (unknown >= unknowns || visited[unknown]) continue;
            visited[unknown] = true;
            if (ofUnknown[unknown] === none || augment(ofUnknown[unknown])) {
                ofUnknown[unknown] = equation;
                ofEquation[equation] = unknown;
                return true;
            }
        }
        return false;
    };
    for (let equation = 0; equation < candidates.length; ++equation) {
        visited = new Array(unknowns).fill(false);
        augment(equation);
    }
    return ofEquation;
}

// Tarjan's strongly connected components, iteratively, roots in order, each component's members sorted, components in the order they close
// (a component before those that read it): stronglyConnectedComponents in engine/src/instantSystem.cpp.
function stronglyConnectedComponents(edges) {
    const count = edges.length;
    const indexOf = new Array(count).fill(none);
    const lowLink = new Array(count).fill(0);
    const onStack = new Array(count).fill(false);
    const stack = [];
    const components = [];
    let next = 0;
    const frames = [];
    for (let root = 0; root < count; ++root) {
        if (indexOf[root] !== none) continue;
        frames.push([root, 0]);
        indexOf[root] = lowLink[root] = next++;
        stack.push(root);
        onStack[root] = true;
        while (frames.length) {
            const frame = frames[frames.length - 1];
            const vertex = frame[0];
            if (frame[1] < edges[vertex].length) {
                const to = edges[vertex][frame[1]++];
                if (to >= count) continue;
                if (indexOf[to] === none) {
                    indexOf[to] = lowLink[to] = next++;
                    stack.push(to);
                    onStack[to] = true;
                    frames.push([to, 0]);
                } else if (onStack[to]) {
                    lowLink[vertex] = Math.min(lowLink[vertex], indexOf[to]);
                }
                continue;
            }
            const done = vertex;
            frames.pop();
            if (frames.length) lowLink[frames[frames.length - 1][0]] = Math.min(lowLink[frames[frames.length - 1][0]], lowLink[done]);
            if (lowLink[done] !== indexOf[done]) continue;
            const component = [];
            for (;;) {
                const member = stack.pop();
                onStack[member] = false;
                component.push(member);
                if (member === done) break;
            }
            component.sort((left, right) => left - right);
            components.push(component);
        }
    }
    return components;
}

const sortedUnique = (list) => [...new Set(list)].sort((left, right) => left - right);

// The states a part reads at an instant: those its equation uses (boundStateIds), by place in the program's state vector.
const partReads = (part, stateRecord) => part.boundStateIds.map((stateId) => stateRecord.get(stateId)?.globalIndex).filter((index) => index !== undefined);

// A program in the older format giving a part (not a node's program): held within each solve, a constant to the unknowns
// (heldProgramPart in engine/src/instantSystem.cpp), so what it reads is not read at the instant (matching, blocks, the matrix).
export const heldProgramPart = (part) => Boolean(part.implementation) && part.nodeOutput === undefined
    && programSourceVersion(part.implementation.kind, part.implementation.source) !== 2;
// The held parts of a model's instant system, in its blocks' rows' order: each one's place in the held values.
export const heldPartsOf = (model) => (model.instant?.blocks ?? []).flatMap((block) => block.rowParts.flat()).filter(heldProgramPart);
const instantReads = (part, stateRecord) => (heldProgramPart(part) ? [] : partReads(part, stateRecord));

// Each condition kept on the found state its matching leads to (planConditions in engine/src/conditionPlan.cpp): the equations are every
// balance (an algebraic state that is not found), in state order, then every condition, in the order the model lists them (its nodes', then
// its relationships'); each balance's candidates its own state first, then the other unknowns it reads; a condition's the unknowns it reads.
// A condition matched to a balance's state is followed through the balance matched to it until a found state. Each is appended, as a part,
// to its home node's parts (`build` makes it, given the home node's plan and the found state's id). The structure was checked when the model
// was (the engine refuses what cannot be homed), so a model that reaches here homes every condition.
function homeConditions({ nodePlans, stateRecord, unknowns, foundIndexes, conditions, build, reducer = null }) {
    const unknownOf = new Map(unknowns.map((index, position) => [index, position]));
    const reach = (reads) => sortedUnique(reads.filter((index) => unknownOf.has(index)).map((index) => unknownOf.get(index)));
    const balanceReads = new Map();
    for (const plan of nodePlans) {
        for (const part of plan.residualParts ?? []) {
            const output = stateRecord.get(part.outputStateId).globalIndex;
            if (!balanceReads.has(output)) balanceReads.set(output, []);
            balanceReads.get(output).push(...instantReads(part, stateRecord));
        }
    }
    const equations = [];
    const equationOfBalance = new Map();
    for (const state of unknowns) {
        if (foundIndexes.has(state)) continue;
        const reached = reach(balanceReads.get(state) ?? []);
        const own = unknownOf.get(state);
        equationOfBalance.set(state, equations.length);
        equations.push({ condition: false, index: state, candidates: [...(reached.includes(own) ? [own] : []), ...reached.filter((unknown) => unknown !== own)] });
    }
    const firstCondition = equations.length;
    // A condition on Rate states alone (a pendulum's rod on its positions): differentiated in time until it reaches a found state (index
    // reduction, as planConditions does with its reducer), its candidates those of its most-differentiated form.
    const reduced = new Map();
    const labelOf = (entry) => `${entry.owner.name}'s ${entry.condition.name ? `${entry.condition.name} ` : ''}condition`;
    conditions.forEach((condition, index) => {
        const used = new Set([...symbolsOfMathJson(condition.condition.left?.mathJson), ...symbolsOfMathJson(condition.condition.right?.mathJson)]);
        const reads = [];
        for (const binding of condition.condition.bindings ?? []) {
            if (binding.kind === 'parameter' || binding.kind === 'time' || !used.has(binding.symbol)) continue;
            const record = stateRecord.get(binding.stateId);
            if (record) reads.push(record.globalIndex);
        }
        let candidates = reach(reads);
        if (!candidates.length && reducer && reads.length) {
            const probePlan = nodePlans[reducer.nodeOfState[reads[0]]];
            const probe = build(condition, probePlan, probePlan.node.states[0].id);
            if (!probe.implementation) {
                const global = reducer.globalOf(probe);
                if (!reducer.readsInstant(global)) {
                    const levels = reducer.differentiate(global, labelOf(condition));
                    if (levels) {
                        candidates = reach(reducer.statesRead(levels.at(-1)));
                        reduced.set(index, levels);
                    }
                }
            }
        }
        equations.push({ condition: true, index, candidates });
    });
    const matchOfEquation = maximumMatching(equations.map((equation) => equation.candidates), unknowns.length);
    for (let index = firstCondition; index < equations.length; ++index) {
        let unknown = matchOfEquation[index];
        let steps = 0;
        while (unknown !== none && !foundIndexes.has(unknowns[unknown]) && steps++ <= equations.length) {
            const balance = equationOfBalance.get(unknowns[unknown]);
            unknown = balance === undefined ? none : matchOfEquation[balance];
        }
        if (unknown === none || !foundIndexes.has(unknowns[unknown])) throw new Error('A condition has no found state left to move.'); // i18n-ignore: the engine refuses the model before an export reaches here
        const home = unknowns[unknown];
        const record = [...stateRecord.values()].find((entry) => entry.globalIndex === home);
        const plan = nodePlans.find((candidate) => candidate.node.id === record.node.id);
        const entry = conditions[equations[index].index];
        const levels = reduced.get(equations[index].index);
        let part = build(entry, plan, record.state.id);
        if (levels) {
            reducer.keep(levels, labelOf(entry), home);
            part = reducer.homePart(levels, plan, record.state.id, labelOf(entry));
        }
        plan.residualParts.push(part);
    }
}

// ---- Index reduction (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce; stage 7), as engine/src/indexReduction.cpp
// reduces: an equation of the instant system reaching no unknown -- a balance whose parts read Rate states only, or a condition on positions
// alone -- differentiated in time until it does, from the export's own parts, in the engine's global symbols and their order (each state its
// place in the state vector, then the time, then the parameters in the order first met), so the reduced residual and the derived
// conditions are the engine's trees operation for operation. A model with no such equation never reaches it.

const stateKey = (index) => `g${index}`;
const timeKey = 'gt';
const parameterKey = (slot) => `gp${slot}`;

// An equation of the index reduction written for a person to read in the exported code's comments, with the model's own names (`names`, by
// global symbol): sums and products without the brackets the code needs, a power as ^, a function by its name. Comments only: nothing
// computes from it.
const readablePrecedence = { Add: 1, Negate: 2, Multiply: 3, Divide: 3, Power: 4 };
function readableEquation(node, names) {
    const write = (item) => {
        if ('literal' in item) return { text: String(item.literal), precedence: item.literal < 0 ? 2 : 9 };
        if ('boolean' in item) return { text: item.boolean ? 'true' : 'false', precedence: 9 };
        if ('symbol' in item) return { text: names.get(item.symbol) ?? item.symbol, precedence: 9 };
        const args = item.args.map(write);
        const wrap = (arg, below) => (arg.precedence < below ? `(${arg.text})` : arg.text);
        switch (item.op) {
        case 'Add': {
            const text = args.map((arg, index) => {
                if (index === 0) return arg.text;
                if (item.args[index].op === 'Negate') return `- ${wrap(write(item.args[index].args[0]), 2)}`;
                if (arg.text.startsWith('-')) return `- ${arg.text.slice(1)}`;
                return `+ ${arg.text}`;
            }).join(' ');
            return { text: text || '0', precedence: 1 };
        }
        case 'Multiply': return { text: args.map((arg) => wrap(arg, 3)).join('*') || '1', precedence: 3 };
        case 'Negate': return { text: `-${wrap(args[0], 3)}`, precedence: 2 };
        case 'Divide': return { text: `${wrap(args[0], 3)}/${wrap(args[1], 4)}`, precedence: 3 };
        case 'Power': return { text: `${wrap(args[0], 5)}^${wrap(args[1], 5)}`, precedence: 4 };
        default: return { text: `${item.op.toLowerCase()}(${args.map((arg) => arg.text).join(', ')})`, precedence: 9 };
        }
    };
    return write(node).text;
}
// A global symbol's place in the engine's order (indexReduction.hpp): states, the time, then parameters.
function globalOrder(key, stateCount) {
    if (key === timeKey) return stateCount;
    if (key.startsWith('gp')) return stateCount + 1 + Number(key.slice(2));
    return Number(key.slice(1));
}
function collectKeys(expression, into = new Set()) {
    if ('symbol' in expression) into.add(expression.symbol);
    for (const argument of expression.args ?? []) collectKeys(argument, into);
    return into;
}
function renamed(expression, map) {
    if ('symbol' in expression) return { symbol: map.get(expression.symbol) ?? expression.symbol };
    if (!expression.args) return expression;
    return { op: expression.op, args: expression.args.map((argument) => renamed(argument, map)) };
}
// A literal as MathJSON that compileExpressionNode reads back as the same double (String's exponent without its plus sign).
const literalText = (value) => String(value).replace('e+', 'e');
export function mathJsonOfNode(expression) {
    if ('literal' in expression) return literalText(expression.literal);
    if ('boolean' in expression) return expression.boolean ? 'True' : 'False';
    if ('symbol' in expression) return expression.symbol;
    return [expression.op, ...expression.args.map(mathJsonOfNode)];
}

// The reducer over a model's plans (IndexReducer): `unknowns` the algebraic and found states' places, `updateIndexes` the Update states'.
export function createIndexReducer({ nodePlans, stateRecord, globalStateCount, unknowns, updateIndexes, compileExpression }) {
    const stateCount = globalStateCount;
    const recordOf = new Array(stateCount);
    for (const record of stateRecord.values()) recordOf[record.globalIndex] = record;
    const nodeOfState = new Array(stateCount).fill(none);
    nodePlans.forEach((plan, index) => { for (const state of plan.node.states) nodeOfState[stateRecord.get(state.id).globalIndex] = index; });
    const algebraic = new Set(unknowns);
    const held = new Set();
    for (const plan of nodePlans) {
        for (const output of plan.nodeProvider?.outputs ?? []) {
            if (!plan.nodeProvider.program || output.setsValue) held.add(stateRecord.get(plan.node.states[output.localIndex].id).globalIndex);
        }
    }
    const update = new Set(updateIndexes);
    const parameters = [];
    const parameterSlot = new Map();
    // Each global symbol's code: a state its place, the time, a parameter as its part holds it.
    const info = new Map();
    const rates = new Map();
    let reduction = null;
    const slotOf = (symbol) => {
        const id = symbol.parameter?.id ?? symbol.text;
        if (!parameterSlot.has(id)) {
            parameterSlot.set(id, parameters.length);
            parameters.push(symbol);
            info.set(parameterKey(parameters.length - 1), symbol);
        }
        return parameterSlot.get(id);
    };
    const stateLabel = (index) => `${recordOf[index].node.name}'s ${recordOf[index].state.symbol ?? recordOf[index].state.name}`;
    // A part (a term, a residual part, a condition's part) in global symbols, negated when it says (globalOf).
    const globalOf = (part) => {
        const map = new Map();
        for (const [key, symbol] of part.symbols) {
            if (symbol.time !== undefined) map.set(key, timeKey);
            else if (symbol.parameter) map.set(key, parameterKey(slotOf(symbol)));
            else if (symbol.globalIndex !== undefined) {
                map.set(key, stateKey(symbol.globalIndex));
                if (!info.has(stateKey(symbol.globalIndex))) info.set(stateKey(symbol.globalIndex), { text: `snapshot[${symbol.globalIndex}]`, globalIndex: symbol.globalIndex, comment: symbol.comment, unit: symbol.unit });
            }
        }
        if (!info.has(timeKey)) info.set(timeKey, { time: 'algebraic', comment: 'simulation time', unit: 's' }); // i18n-ignore: a comment in the exported code
        const expression = renamed(compileExpression(part.mathJson), map);
        return part.negate ? { op: 'Negate', args: [expression] } : expression;
    };
    const sortedKeys = (expression) => [...collectKeys(expression)].sort((left, right) => globalOrder(left, stateCount) - globalOrder(right, stateCount));
    const statesRead = (expression) => sortedKeys(expression).map((key) => globalOrder(key, stateCount)).filter((index) => index < stateCount);
    const instantState = (index) => algebraic.has(index) || held.has(index);
    const readsInstant = (expression) => statesRead(expression).some(instantState);
    const refuse = (variant, values) => { throw new LocalizedError(`engine.issue.constraintNotDifferentiable.${variant}`, values); };
    // A Rate state's equation (rateOf): the sum of the terms into it, node by node, in each node's order; null for zero.
    const rateOf = (index) => {
        if (rates.has(index)) return rates.get(index);
        let rate = { expression: null };
        rates.set(index, rate);
        if (update.has(index)) return rate;
        for (const plan of nodePlans) {
            const provider = plan.nodeProvider;
            for (const output of provider?.outputs ?? []) {
                if (output.setsValue || output.residual || stateRecord.get(plan.node.states[output.localIndex].id).globalIndex !== index) continue;
                rate = { refusal: 'program', owner: plan.node.name };
                rates.set(index, rate);
                return rate;
            }
            for (const task of plan.contributions) {
                if (stateRecord.get(task.outputStateId).globalIndex !== index) continue;
                if (task.implementation) {
                    rate = { refusal: 'program', owner: task.programOwner?.text?.replace(/^node /, '') ?? plan.node.name };
                    rates.set(index, rate);
                    return rate;
                }
                if (task.patternLoop) throw new LocalizedError('codeExport.reducedArray', { state: stateLabel(index) });
                rate.expression = plusNode(rate.expression, globalOf(task));
            }
        }
        return rate;
    };
    // Differentiated until it reads an unknown, at most three times (differentiate): its levels, or null. A balance's (`state`, its unknown)
    // goes on past the limit only to count its index, refused by name as the engine refuses it (constraintIndexTooHigh).
    const differentiate = (equation, label, state = null) => {
        const levels = [equation];
        const counted = state === null ? 3 : 3 + 4;
        for (let order = 1; order <= counted; order += 1) {
            const last = levels.at(-1);
            let total = null;
            for (const key of sortedKeys(last)) {
                const index = globalOrder(key, stateCount);
                if (index > stateCount) {
                    if (info.get(key)?.schedule !== undefined) refuse('schedule', { equation: label });
                    continue;
                }
                let partial;
                try {
                    partial = differentiateNode(last, key);
                } catch {
                    refuse('expression', { equation: label });
                }
                if (!partial) continue;
                if (index === stateCount) {
                    total = plusNode(total, partial);
                    continue;
                }
                if (algebraic.has(index)) return null;
                const rate = rateOf(index);
                if (rate.refusal) refuse(rate.refusal, { equation: label, state: stateLabel(index), owner: rate.owner });
                if (!rate.expression) continue;
                total = plusNode(total, productNode(partial, rate.expression));
            }
            levels.push(total ? simplifiedNode(total) : { literal: 0 });
            if (readsInstant(levels.at(-1))) {
                if (order <= 3) return levels;
                throw new LocalizedError('engine.issue.constraintIndexTooHigh', { states: stateLabel(state), statesCount: 1, index: order + 1 });
            }
        }
        return null;
    };
    // The model's names for the global symbols, as the comments write them: a state its node's name and its symbol, a parameter its symbol, t.
    const readableName = (key) => {
        const symbol = info.get(key);
        if (key === timeKey) return 't';
        if (symbol?.globalIndex !== undefined && !symbol.parameter) return `${recordOf[symbol.globalIndex].node.name}.${recordOf[symbol.globalIndex].state.symbol ?? recordOf[symbol.globalIndex].state.name}`;
        return symbol?.parameter?.symbol ?? symbol?.symbol ?? symbol?.text ?? key;
    };
    // A reduced equation's levels as comment lines (derivedComments), written beside its residual part in the exported code: each level as an
    // equation in the model's names, the levels before the last kept by correction after every step, the last finding `state` at every instant.
    const derivedComments = (levels, state) => {
        const names = new Map([...new Set(levels.flatMap((level) => [...collectKeys(level)]))].map((key) => [key, readableName(key).replace(/\s+/g, ' ')]));
        const order = ['as written', 'd/dt', 'd²/dt²', 'd³/dt³'];
        const found = `${recordOf[state].node.name}.${recordOf[state].state.symbol ?? recordOf[state].state.name}`.replace(/\s+/g, ' ');
        return [
            `differentiated ${['', 'once', 'twice', 'three times'][levels.length - 1]} (index ${levels.length}), each level below:`,
            ...levels.map((level, index) => `  ${`${order[index]}:`.padEnd(14)}${readableEquation(level, names)} = 0   (${index + 1 < levels.length ? 'kept by correction after every step' : `finds ${found} at every instant`})`)
        ];
    };
    // A reduced equation's derived levels kept (keep): each with its derivative by every state it reads, in their order.
    const keep = (levels, label, state) => {
        reduction ??= { derived: [], equationLabels: [], equationStates: [], equationDifferentiations: [], index: 0 };
        const equation = reduction.equationLabels.length;
        reduction.equationLabels.push(label);
        reduction.equationStates.push(state);
        reduction.equationDifferentiations.push(levels.length - 1);
        reduction.index = Math.max(reduction.index, levels.length);
        for (let level = 0; level + 1 < levels.length; level += 1) {
            const value = levels[level];
            const byState = [];
            for (const key of sortedKeys(value)) {
                const index = globalOrder(key, stateCount);
                if (index >= stateCount) continue;
                const derivative = differentiateNode(value, key);
                if (derivative) byState.push([index, simplifiedNode(derivative)]);
            }
            reduction.derived.push({ value, byState, level, equation });
        }
    };
    // The reduced equation (its last level) as a part of its home node, kept on `outputStateId` (homeTask): its symbols the global ones it
    // reads; every level written in its comments.
    const homePart = (levels, plan, outputStateId, label) => {
        const expression = levels.at(-1);
        const symbols = new Map(sortedKeys(expression).map((key) => [key, info.get(key)]));
        return {
            entityLabel: `${label}, reduced`, derivedComments: derivedComments(levels, stateRecord.get(outputStateId).globalIndex), entity: null, outputStateId, outputLocalIndex: plan.localIndexByStateId.get(outputStateId), negate: false, symbols, // i18n-ignore: names the part in the exported code's comments
            mathJson: mathJsonOfNode(expression), implementation: null, boundStateIds: statesRead(expression).map((index) => recordOf[index].state.id), algebraic: false,
            stateBindings: [], outputUnit: '', programOwner: null, plan, editorTarget: null, arrayId: null, reduced: true
        };
    };
    // The levels and the states each moves (finish): a level's constraints, and the Rate states it reads that no lower level reads.
    const finish = () => {
        if (!reduction) return null;
        const levelCount = Math.max(0, ...reduction.derived.map((derived) => derived.level + 1));
        reduction.levelConstraints = Array.from({ length: levelCount }, () => []);
        reduction.levelMoves = Array.from({ length: levelCount }, () => []);
        reduction.derived.forEach((derived, index) => reduction.levelConstraints[derived.level].push(index));
        // The Rate states a derived condition can move. A Rate state with no rate (a fixed pivot's position) is a constant of the motion: never moved.
        const movable = (index) => reduction.derived[index].byState.map(([state]) => state).filter((state) => !algebraic.has(state) && !update.has(state) && !held.has(state) && rateOf(state).expression);
        const lower = new Set();
        for (let level = 0; level < levelCount; level += 1) {
            const read = new Set();
            for (const index of reduction.levelConstraints[level]) for (const state of movable(index)) read.add(state);
            const sorted = [...read].sort((left, right) => left - right);
            reduction.levelMoves[level] = sorted.filter((state) => !lower.has(state));
            for (const state of sorted) lower.add(state);
            if (reduction.levelMoves[level].length) continue;
            // Every state it reads moved by a lower level already: projected with the lower constraints reaching its moves held as rows of its
            // own (and their states moved), until none join, as the engine's finish() does, so the lower levels stay met.
            const moves = new Set(sorted);
            const kept = [];
            for (let grew = true; grew;) {
                grew = false;
                reduction.derived.forEach((derived, index) => {
                    if (derived.level >= level || kept.includes(index)) return;
                    const own = movable(index);
                    if (!own.some((state) => moves.has(state))) return;
                    kept.push(index);
                    for (const state of own) moves.add(state);
                    grew = true;
                });
            }
            reduction.levelConstraints[level].push(...kept.sort((left, right) => left - right));
            reduction.levelMoves[level] = [...moves].sort((left, right) => left - right);
        }
        reduction.info = info;
        reduction.stateCount = stateCount;
        reduction.stateLabel = stateLabel;
        return reduction;
    };
    return { globalOf, readsInstant, instantState, statesRead, differentiate, keep, homePart, finish, stateLabel, nodeOfState };
}

// The balances reaching no unknown reduced (reduceBalances), before the conditions are homed: each balance's parts replaced by the reduced
// residual, kept on its state, at the end of its node's parts.
function reduceBalances({ nodePlans, stateRecord, unknowns, foundIndexes, reducer }) {
    for (const state of unknowns) {
        if (foundIndexes.has(state)) continue;
        const homeIndex = reducer.nodeOfState[state];
        if (homeIndex === none) continue;
        const plan = nodePlans[homeIndex];
        const isHere = (part) => stateRecord.get(part.outputStateId).globalIndex === state;
        let programPart = false;
        let any = false;
        let sum = null;
        // A program's part reading an unknown (0 = i - diode(V), V read by the program alone) reaches it: index 1, left as it is.
        let instant = false;
        for (const part of plan.residualParts ?? []) {
            if (!isHere(part)) continue;
            any = true;
            if (part.implementation) {
                programPart = true;
                if (partReads(part, stateRecord).some(reducer.instantState)) instant = true;
                continue;
            }
            sum = plusNode(sum, reducer.globalOf(part));
        }
        if (!any || !sum || instant || reducer.readsInstant(sum)) continue;
        const label = reducer.stateLabel(state);
        if (programPart) throw new LocalizedError('engine.issue.constraintNotDifferentiable.programPart', { equation: label });
        if (!reducer.statesRead(sum).length) continue;
        const levels = reducer.differentiate(sum, label, state);
        if (!levels) continue;
        reducer.keep(levels, label, state);
        const stateId = [...stateRecord.values()].find((record) => record.globalIndex === state).state.id;
        plan.residualParts = [...plan.residualParts.filter((part) => !isHere(part)), reducer.homePart(levels, plan, stateId, label)];
    }
}

// The symbols an expression names (its leaves that are not numbers), as conditionPlan.cpp's symbolsOf reads them.
function symbolsOfMathJson(expression, into = new Set()) {
    if (Array.isArray(expression)) {
        expression.slice(1).forEach((argument) => symbolsOfMathJson(argument, into));
    } else if (expression !== undefined && expression !== null && typeof expression !== 'object') {
        const text = String(expression);
        if (!['True', 'False'].includes(text) && !Number.isFinite(Number(text)) && text !== '') into.add(text);
    }
    return into;
}

// The instant system of a model buildModel built, its algebraic and found states' parts already in each node plan's `residualParts` (own
// parts first, then the relationships', as the engine's residual tasks are): conditions homed, then the unknowns matched to the equations,
// the blocks found in dependency order, each block's parts differentiated. `conditions` lists { condition, owner, relationship } in the
// model's order; `buildCondition(entry, homePlan, homeStateId)` makes a condition's part. Null when the model has no algebraic state.
//
// Returns { unknowns (places in the state vector, sorted), blocks, exactTime, nodeLocalBlocks }: each block { unknowns (its unknowns'
// places), rows (per unknown, the place of the state whose residual is its row), rowParts (per row, its parts in the order they are summed),
// derivatives (per entry of its matrix in order: row, column, the derivative's expression, the part's symbols, whether negated), timeTerms
// (per row, the derivatives by the time: the reduced Jacobian's time column), outsideTerms (the derivatives by states outside the block,
// for the reduced Jacobian: row, state, expression, symbols, negate), exactTime }.
export function compileInstantSystem({ nodePlans, stateRecord, globalStateCount, unknownIds, foundIds, conditions, buildCondition, compileExpression, updateIndexes = [] }) {
    compileNode = compileExpression;
    const unknowns = sortedUnique([...unknownIds].map((stateId) => stateRecord.get(stateId)?.globalIndex).filter((index) => index !== undefined));
    if (!unknowns.length) return null;
    const foundIndexes = new Set([...foundIds].map((stateId) => stateRecord.get(stateId)?.globalIndex).filter((index) => index !== undefined));
    // Index reduction (stage 7): the balances reaching no unknown reduced, then the conditions as they are homed.
    const reducer = createIndexReducer({ nodePlans, stateRecord, globalStateCount, unknowns, updateIndexes, compileExpression });
    reduceBalances({ nodePlans, stateRecord, unknowns, foundIndexes, reducer });
    if (foundIndexes.size || conditions.length) homeConditions({ nodePlans, stateRecord, unknowns, foundIndexes, conditions, build: buildCondition, reducer });
    const reduction = reducer.finish();
    const entryOfState = new Array(globalStateCount).fill(none);
    unknowns.forEach((index, entry) => { entryOfState[index] = entry; });
    const count = unknowns.length;
    const nodeIndexOfState = new Array(globalStateCount).fill(none);
    nodePlans.forEach((plan, nodeIndex) => {
        for (const state of plan.node.states) nodeIndexOfState[stateRecord.get(state.id).globalIndex] = nodeIndex;
    });
    // Incidence: each unknown's residual reads the unknowns its parts use.
    const reads = Array.from({ length: count }, () => []);
    for (const plan of nodePlans) {
        for (const part of plan.residualParts ?? []) {
            const output = entryOfState[stateRecord.get(part.outputStateId).globalIndex];
            for (const index of instantReads(part, stateRecord)) if (entryOfState[index] !== none) reads[output].push(entryOfState[index]);
        }
    }
    for (let entry = 0; entry < count; ++entry) reads[entry] = sortedUnique(reads[entry]);
    // Matching: each equation one of the unknowns it reads, its own first.
    const candidates = reads.map((list, entry) => [...(list.includes(entry) ? [entry] : []), ...list.filter((unknown) => unknown !== entry)]);
    const matching = maximumMatching(candidates, count);
    const equationOf = new Array(count).fill(none);
    matching.forEach((unknown, equation) => {
        if (unknown === none) throw new Error('An algebraic state\'s equation could not be matched to an unknown.'); // i18n-ignore: the engine refuses the model before an export reaches here
        equationOf[unknown] = equation;
    });
    const depends = Array.from({ length: count }, (_, unknown) => reads[equationOf[unknown]]);
    const blocks = [];
    for (const component of stronglyConnectedComponents(depends)) {
        const rows = component.map((entry) => unknowns[equationOf[entry]]);
        const residualNodes = [];
        for (const row of rows) if (!residualNodes.includes(nodeIndexOfState[row])) residualNodes.push(nodeIndexOfState[row]);
        const rowOfState = new Map(rows.map((state, row) => [state, row]));
        const columnOfState = new Map(component.map((entry, column) => [unknowns[entry], column]));
        const rowParts = rows.map(() => []);
        let programPart = false;
        for (const nodeIndex of residualNodes) {
            for (const part of nodePlans[nodeIndex].residualParts) {
                const row = rowOfState.get(stateRecord.get(part.outputStateId).globalIndex);
                if (row === undefined) continue;
                rowParts[row].push(part);
                if (part.implementation) programPart = true;
            }
        }
        blocks.push({ entries: component, unknowns: component.map((entry) => unknowns[entry]), rows, residualNodes, rowParts, columnOfState, programPart,
            derivatives: null, plainDerivatives: null, timeTerms: null, outsideTerms: null, exactTime: true, allTerms: null });
    }
    differentiateBlocks(blocks, nodePlans, stateRecord);
    // Euler, node by node: a block whose unknowns are all one node's, and which no other node reads, is that node's own, found again at its
    // substeps (nodeLocalBlocks in compileInstantSystem).
    const readers = Array.from({ length: globalStateCount }, () => []);
    const noteTask = (nodeIndex, task) => {
        for (const symbol of task.symbols?.values() ?? []) if (symbol.globalIndex !== undefined && !symbol.parameter && symbol.time === undefined) readers[symbol.globalIndex].push(nodeIndex);
    };
    nodePlans.forEach((plan, nodeIndex) => {
        for (const task of plan.contributions) noteTask(nodeIndex, task);
        for (const task of plan.algebraic) noteTask(nodeIndex, task);
        for (const task of plan.oncePerStep ?? []) noteTask(nodeIndex, task);
        if (plan.nodeProvider) noteTask(nodeIndex, plan.nodeProvider);
        for (const task of plan.residualParts ?? []) noteTask(nodeIndex, task);
    });
    const relationshipUpdates = nodePlans.some((plan) => [...plan.algebraic, ...(plan.oncePerStep ?? [])].some((task) => task.programOwner === null && task.entityLabel?.startsWith('relationship')));
    const nodeLocalBlocks = nodePlans.map(() => []);
    blocks.forEach((block, blockIndex) => {
        if (block.programPart) return;
        let owner = none;
        let local = true;
        for (const state of block.unknowns) {
            const node = nodeIndexOfState[state];
            if (owner === none) owner = node;
            if (node !== owner) { local = false; break; }
            for (const reader of readers[state]) if (reader !== owner) local = false;
        }
        if (local && owner !== none && !relationshipUpdates) nodeLocalBlocks[owner].push(blockIndex);
    });
    return { unknowns, blocks, nodeLocalBlocks, nodeIndexOfState, reduction };
}

// A part as the solves read it once events are located: its latched form (each comparison of a condition reading its latch, `latched`, set
// by codeExport.mjs's latchConditions, as eventLocation.cpp latches the instant system's residual nodes), else the part itself.
const latchedForm = (part) => part.latched ?? part;

// Each block's parts differentiated (differentiateBlockParts in engine/src/instantSystem.cpp): its matrix's entries (`derivatives`, from the
// latched forms where events are located; `plainDerivatives` from the parts as they are, which the start's solve reads), the derivatives by
// the time (`timeTerms`) and by states outside the block (`outsideTerms`), whether its time derivatives are exact, and every derivative in
// the engine's order (`allTerms`, for the reduced Jacobian).
function differentiateBlocks(blocks, nodePlans, stateRecord) {
    for (const block of blocks) {
        const derivatives = [];
        const plainDerivatives = [];
        const timeTerms = [];
        const outsideTerms = [];
        let exactTime = true;
        let latched = false;
        block.rowParts.forEach((parts, row) => {
            for (const part of parts) {
                if (part.implementation) {
                    exactTime = false;
                    continue;
                }
                if (part.latched) latched = true;
                const plain = compileNode(part.mathJson);
                for (const [key, symbol] of part.symbols) {
                    if (!symbol.parameter || symbol.schedule === undefined) continue;
                    if (differentiateNode(plain, key)) exactTime = false;
                }
            }
        });
        // In the engine's order: the residual nodes in order, each node's parts in order, each part's bindings in order.
        for (const nodeIndex of block.residualNodes) {
            for (const part of nodePlans[nodeIndex].residualParts) {
                const row = block.rows.indexOf(stateRecord.get(part.outputStateId).globalIndex);
                if (row < 0 || part.implementation) continue;
                for (const [form, into, all] of [[latchedForm(part), derivatives, true], ...(latched ? [[part, plainDerivatives, false]] : [])]) {
                    const compiled = compileNode(form.mathJson);
                    for (const [key, symbol] of form.symbols) {
                        if (symbol.parameter || symbol.latch) continue;
                        const derivative = differentiateNode(compiled, key);
                        if (!derivative) continue;
                        const term = { row, expression: derivative, symbols: form.symbols, negate: part.negate };
                        if (symbol.time !== undefined) {
                            if (all) timeTerms.push(term);
                            continue;
                        }
                        if (symbol.globalIndex === undefined) continue;
                        const column = block.columnOfState.get(symbol.globalIndex);
                        if (column === undefined) {
                            if (all) outsideTerms.push({ ...term, state: symbol.globalIndex });
                        } else {
                            into.push({ ...term, column });
                        }
                    }
                }
            }
        }
        Object.assign(block, { derivatives, plainDerivatives: latched ? plainDerivatives : derivatives, timeTerms, outsideTerms, exactTime, latched });
        block.allTerms = allTermsInOrder(block, nodePlans, stateRecord);
    }
}

// After latchConditions has latched the parts with conditions: every block differentiated again from their latched forms.
export function relatchInstant(model) {
    differentiateBlocks(model.instant.blocks, model.nodePlans, model.stateRecord);
}

// A block's derivatives in the order constraintRowDerivatives lists them: its residual nodes in order, each node's parts in order (those of
// the block's rows), each part's bindings in order, a state's or the time's derivative where it is not zero.
function allTermsInOrder(block, nodePlans, stateRecord) {
    const rowOfState = new Map(block.rows.map((state, row) => [state, row]));
    const terms = [];
    for (const nodeIndex of block.residualNodes) {
        for (const part of nodePlans[nodeIndex].residualParts) {
            const row = rowOfState.get(stateRecord.get(part.outputStateId).globalIndex);
            if (row === undefined || part.implementation) continue;
            const form = latchedForm(part);
            const compiled = compileNode(form.mathJson);
            // A part with conditions: its derivative as the part is too, read before the run's start has latched its conditions.
            const plainCompiled = part.latched ? compileNode(part.mathJson) : null;
            for (const [key, symbol] of form.symbols) {
                if (symbol.parameter || symbol.latch) continue;
                const derivative = differentiateNode(compiled, key);
                if (!derivative) continue;
                const plain = plainCompiled ? { expression: differentiateNode(plainCompiled, key), symbols: part.symbols } : null;
                if (symbol.time !== undefined) terms.push({ row, state: null, expression: derivative, symbols: form.symbols, negate: part.negate, plain });
                else if (symbol.globalIndex !== undefined) terms.push({ row, state: symbol.globalIndex, expression: derivative, symbols: form.symbols, negate: part.negate, plain });
            }
        }
    }
    return terms;
}

// ---- Code: the instant system written into an exported program ----

// A part's or a derivative's symbols as code reading `vector` (the values the solve works in) at `time`: a state its place in the vector, the
// time the solve's, a scheduled parameter its schedule at that time, a fixed one its literal.
export function instantSymbolTexts(symbols, language, vector, time) {
    return new Map([...symbols].map(([key, symbol]) => {
        if (symbol.time !== undefined) return [key, time];
        if (symbol.schedule !== undefined) return [key, language === 'python' ? `schedule_value(${symbol.schedule}, ${time})` : `scheduleValue(${symbol.schedule}, ${time})`];
        if (symbol.globalIndex !== undefined && !symbol.parameter) return [key, `${vector}[${symbol.globalIndex}]`];
        return [key, language === 'python' ? symbol.python ?? symbol.text : symbol.text];
    }));
}

// A state as the solve's messages name it: "Node's symbol".
function stateLabel(model, index) {
    const record = [...model.stateRecord.values()].find((entry) => entry.globalIndex === index);
    return `${record.node.name}'s ${record.state.symbol ?? record.state.name}`;
}

const quoted = (text) => JSON.stringify(text);

// The solve's settings from the run (configureInstantSystem in engine/src/simulationRunner.cpp): under Adaptive and Stiff the run's
// tolerances, every state's absolute one (its own where it sets one, at least the relative one for an algebraic state without its own in the
// mass-matrix form); under Euler and Runge-Kutta 4 each state's own; `constraints.tolerance` and `constraints.iterationLimit` when said.
export function instantSettingsOf(model, meta, runConfiguration, { errorControlled, tolerance, massMatrix = false }) {
    const absolute = new Array(model.globalStateCount).fill(tolerance.absolute);
    const own = new Array(model.globalStateCount).fill(0);
    for (const plan of model.nodePlans) {
        for (const state of plan.node.states) {
            const value = state.numerics?.absoluteTolerance;
            if (value === undefined) continue;
            const index = model.stateRecord.get(state.id).globalIndex;
            absolute[index] = value;
            own[index] = 1;
        }
    }
    if (massMatrix) for (const index of model.instant.unknowns) if (!own[index]) absolute[index] = Math.max(absolute[index], tolerance.relative);
    const constraints = runConfiguration?.constraints ?? {};
    return { errorControlled, relative: tolerance.relative, absolute, own, tolerance: constraints.tolerance ?? 0, iterationLimit: constraints.iterationLimit ?? 50 };
}

// The block as instantSolve.hpp solves it, its residual and matrix from the program's own functions (cppInstantLines): written once, before
// main, into a C++ program with algebraic states.
export const cppInstantBlockView = `// A part of an algebraic state's equation giving no number, and a solve not converging: under Adaptive and Stiff, within a step, the step is
// rejected and tried shorter, as the engine rejects it; anywhere else the run stops.
struct InstantPartNonFinite : std::runtime_error { using std::runtime_error::runtime_error; };
struct InstantNotConverged : std::runtime_error { using std::runtime_error::runtime_error; };

// A block of the instant system as instantSolve.hpp solves it: its unknowns' places in \`values\`, which its residual writes them into and
// reads, at \`time\`.
template <typename Residual, typename Entries>
struct InstantBlockView {
    std::size_t index;
    const std::vector<std::size_t>& states;
    std::vector<double>& values;
    double time;
    Residual& residualOf;
    Entries& entriesOf;
    const char* names;
    std::size_t size() const { return states.size(); }
    std::size_t state(std::size_t unknown) const { return states[unknown]; }
    double value(std::size_t unknown) const { return values[states[unknown]]; }
    bool implicitRow(std::size_t) const { return true; }
    void residual(const std::vector<double>& y, std::vector<double>& r) { residualOf(index, values, time, y, r); }
    bool residualTrial(const std::vector<double>& y, std::vector<double>& r) {
        std::vector<double> into(r.size());
        try {
            residualOf(index, values, time, y, into);
        } catch (const InstantPartNonFinite&) {
            return false;
        }
        for (const double value : into) if (!std::isfinite(value)) return false;
        r = std::move(into);
        return true;
    }
    void entries(std::vector<konjugate::integrators::RowDerivative>& out) { entriesOf(index, values, time, out); }
    void refreshed() {}
    [[noreturn]] void singular() {
        throw std::runtime_error(std::string("The equations of ") + names + " cannot be solved at t = " + std::to_string(time) + " s: their matrix is singular there.");
    }
    [[noreturn]] void notConverged(const std::vector<double>&, std::size_t tries, konjugate::integrators::InstantSolve) {
        throw InstantNotConverged(std::string("The equations of ") + names + " were not solved within " + std::to_string(tries) + " tries at t = " + std::to_string(time) + " s.");
    }
};
`;

// A part's value as the residual reads it: a part with conditions its latched form once events are located (`instantLatched` set), the
// part as it is before (the start's solve).
function cppPartValue(part, emit) {
    const plain = emit(compileNode(part.mathJson), instantSymbolTexts(part.symbols, 'cpp', 'values', 'instantTime'));
    if (!part.latched) return plain;
    return `instantLatched ? (${emit(compileNode(part.latched.mathJson), instantSymbolTexts(part.latched.symbols, 'cpp', 'values', 'instantTime'))}) : (${plain})`;
}

function pythonPartValue(part, emit) {
    const plain = emit(compileNode(part.mathJson), instantSymbolTexts(part.symbols, 'python', 'values', 'instant_time'));
    if (!part.latched) return plain;
    return `(${emit(compileNode(part.latched.mathJson), instantSymbolTexts(part.latched.symbols, 'python', 'values', 'instant_time'))}) if instant_latched[0] is not None else (${plain})`; // i18n-ignore: generated Python
}

// Each block's unknowns named for the solve's messages (the first three, then how many more).
function blockNames(model, block) {
    const names = block.unknowns.map((index) => stateLabel(model, index));
    return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

// The instant system's declarations in a C++ program's main (before the start's solve): the settings, each block's unknowns, its residual and
// its matrix as functions of the values the solve works in and its time, the points kept, and
//   instantSolveBlock(block, kind, time, values, final)  one block solved into `values` (instantSolve.hpp's solveInstantBlock), the
//                                                 residual it ended with into `final`,
//   instantSolveAll(kind, time, values)           every block in order, as a fresh solve (applyInstantSystem),
//   instantAccept(kind, time, values, solve)      every block solved (when `solve`) and kept at `values` (acceptInstantSystem).
// `rejects`: the method retries a rejected step (Adaptive, Stiff), so a stage's failure is konjugate::integrators::StageRejected.
// `retryAsJump` (a Model Exchange FMU, whose host's solver asks anywhere): a stage's failed solve tried again as after a jump, then refused.
// `emit(expression, texts)` writes an expression as the program writes its others.
// `programs` (codeExport.mjs's instantProgramEmitter): a program's part's value (`residual(part, indent)`, lines setting `part`) and a block's
// programs' entries by differences (`entries(block, indent)`), for blocks with parts a program gives.
export function cppInstantLines(model, settings, { rejects, emit, doubleLiteral, member = false, rejection = 'konjugate::integrators::StageRejected', retryAsJump = false, programs = null }) {
    const { blocks } = model.instant;
    const held = heldPartsOf(model).length;
    // In a program's main the functions are lambdas; in an FMU's model (`member`) they are its member functions and the data its members.
    const indent = '    ';
    const fn = (name, args, body) => (member
        ? [`${indent}void ${name}(${args}) {`, ...body, `${indent}}`]
        : [`${indent}const auto ${name} = [&](${args}) {`, ...body, `${indent}};`]);
    const residualCases = blocks.flatMap((block, blockIndex) => [
        `${indent}        case ${blockIndex}: {`,
        ...block.unknowns.map((index, unknown) => `${indent}            values[${index}] = y[${unknown}];`),
        ...block.rowParts.flatMap((parts, row) => parts.flatMap((part, position) => [
            `${indent}            {`,
            `${indent}                // ${part.entityLabel}`,
            ...(part.derivedComments ?? []).map((line) => `${indent}                // ${line}`),
            ...(part.implementation ? [`${indent}                double part = 0.0;`, ...programs.residual(part, `${indent}                `)] : [`${indent}                double part = ${cppPartValue(part, emit)};`]),
            part.negate ? `${indent}                part = -part;` : null,
            `${indent}                if (!std::isfinite(part)) throw InstantPartNonFinite(${quoted(`A part of ${stateLabel(model, block.rows[row])}'s equation gave a value that is not a number at t = `)} + std::to_string(instantTime) + " s.");`,
            `${indent}                r[${row}] ${position === 0 ? '=' : '+='} part;`,
            `${indent}            }`
        ].filter((line) => line !== null))),
        `${indent}            break;`,
        `${indent}        }`
    ]);
    const entryLines = (terms, at) => terms.map((term) => `${at}{ const double value = ${emit(term.expression, instantSymbolTexts(term.symbols, 'cpp', 'values', 'instantTime'))}; out.push_back({${term.row}, ${term.column}, ${term.negate ? '-value' : 'value'}}); }`);
    const entryCases = blocks.flatMap((block, blockIndex) => [
        `${indent}        case ${blockIndex}: {`,
        // Once events are located, the parts' latched forms' derivatives (the start's solve reads the parts as they are).
        ...(block.latched ? [
            `${indent}            if (instantLatched) {`,
            ...entryLines(block.derivatives, `${indent}                `),
            `${indent}            } else {`,
            ...entryLines(block.plainDerivatives, `${indent}                `),
            `${indent}            }`
        ] : entryLines(block.derivatives, `${indent}            `)),
        // Then its programs' parts' entries, by differences (constraintRowDerivatives in engine/src/instantSystem.cpp).
        ...(block.programPart ? programs.entries(block, `${indent}            `) : []),
        `${indent}            break;`,
        `${indent}        }`
    ]);
    // The block's view: in a member function its residual and matrix bound to the model.
    const viewLines = (values, time) => [
        ...(member ? [
            `${indent}    auto residualOf = [this](std::size_t at, std::vector<double>& into, double when, const std::vector<double>& y, std::vector<double>& r) { instantResidual(at, into, when, y, r); };`,
            `${indent}    auto entriesOf = [this](std::size_t at, const std::vector<double>& from, double when, std::vector<konjugate::integrators::RowDerivative>& out) { instantEntries(at, from, when, out); };`,
            `${indent}    InstantBlockView<decltype(residualOf), decltype(entriesOf)> view{block, instantBlockStates[block], ${values}, ${time}, residualOf, entriesOf, instantBlockNames[block]};`
        ] : [`${indent}    InstantBlockView<decltype(instantResidual), decltype(instantEntries)> view{block, instantBlockStates[block], ${values}, ${time}, instantResidual, instantEntries, instantBlockNames[block]};`])
    ];
    return [
        `${indent}// The instant system (docs/proposals/algebraicConstraints.md): the algebraic and found states, solved in ${blocks.length} block${blocks.length === 1 ? '' : 's'} in the`,
        `${indent}// engine's order by instantSolve.hpp's Newton iteration, each from its values and matrix kept at the last accepted point.`,
        `${indent}const konjugate::integrators::InstantSettings instantSettings = [] {`,
        `${indent}    konjugate::integrators::InstantSettings settings;`,
        `${indent}    settings.errorControlled = ${settings.errorControlled};`,
        `${indent}    settings.relative = ${doubleLiteral(settings.relative)};`,
        `${indent}    settings.absolute = { ${settings.absolute.map(doubleLiteral).join(', ')} };`,
        `${indent}    settings.ownAbsolute = { ${settings.own.join(', ')} };`,
        `${indent}    settings.tolerance = ${doubleLiteral(settings.tolerance)};`,
        `${indent}    settings.iterationLimit = ${settings.iterationLimit};`,
        `${indent}    return settings;`,
        `${indent}}();`,
        // The conditions' latches the parts with conditions read, once events are located (the switching conditions'); none at the start.
        ...(!member && blocks.some((block) => block.latched) ? [`${indent}const std::vector<double>* instantLatched = nullptr;`] : []),
        `${indent}const std::vector<std::vector<std::size_t>> instantBlockStates = { ${blocks.map((block) => `{ ${block.unknowns.join(', ')} }`).join(', ')} };`,
        `${indent}const char* const instantBlockNames[${blocks.length}] = { ${blocks.map((block) => quoted(blockNames(model, block))).join(', ')} };`,
        `${indent}std::vector<konjugate::integrators::InstantKept> instantKept = std::vector<konjugate::integrators::InstantKept>(${blocks.length});`,
        `${indent}std::vector<std::vector<double>> instantFinal = std::vector<std::vector<double>>(${blocks.length});`,
        // The older-format programs' parts, each given at its first evaluation in a solve and held through the rest of it.
        ...(held ? [`${indent}std::vector<double> instantHeld = std::vector<double>(${held}, 0.0);`, `${indent}std::vector<unsigned char> instantHeldSet = std::vector<unsigned char>(${held}, 0);`] : []),
        `${indent}// Each block's rows at \`y\`, its unknowns written into \`values\` first: each row the sum of its state's parts, in the engine's order.`,
        ...fn('instantResidual', 'std::size_t block, std::vector<double>& values, double instantTime, const std::vector<double>& y, std::vector<double>& r', [
            `${indent}    switch (block) {`,
            ...residualCases,
            `${indent}        default: break;`,
            `${indent}    }`
        ]),
        `${indent}// Each block's matrix at \`values\`: every part's derivative by each of the block's unknowns it reads, in the engine's order.`,
        ...fn('instantEntries', 'std::size_t block, const std::vector<double>& values, double instantTime, std::vector<konjugate::integrators::RowDerivative>& out', [
            `${indent}    out.clear();`,
            `${indent}    switch (block) {`,
            ...entryCases,
            `${indent}        default: break;`,
            `${indent}    }`
        ]),
        ...fn('instantSolveBlock', 'std::size_t block, konjugate::integrators::InstantSolve kind, double time, std::vector<double>& values, std::vector<double>& final', [
            ...viewLines('values', 'time'),
            ...(retryAsJump ? [
                // A host's own solver (a Model Exchange FMU's) asks at points no step of Konjugate's would: a stage's solve that fails there is
                // tried again from the point kept as after a jump (its line search and longer limit) before the evaluation is refused.
                `${indent}    std::vector<double> before(instantBlockStates[block].size());`,
                `${indent}    for (std::size_t unknown = 0; unknown < before.size(); ++unknown) before[unknown] = values[instantBlockStates[block][unknown]];`,
                `${indent}    try {`,
                `${indent}        konjugate::integrators::solveInstantBlock(view, instantKept[block], kind, instantSettings, final);`,
                `${indent}        return;`,
                `${indent}    } catch (const InstantPartNonFinite& error) {`,
                `${indent}        if (kind != konjugate::integrators::InstantSolve::stage) throw ${rejection}(error.what());`,
                `${indent}    } catch (const InstantNotConverged& error) {`,
                `${indent}        if (kind != konjugate::integrators::InstantSolve::stage) throw ${rejection}(error.what());`,
                `${indent}    }`,
                `${indent}    for (std::size_t unknown = 0; unknown < before.size(); ++unknown) values[instantBlockStates[block][unknown]] = before[unknown];`,
                `${indent}    try {`,
                `${indent}        konjugate::integrators::solveInstantBlock(view, instantKept[block], konjugate::integrators::InstantSolve::jump, instantSettings, final);`,
                `${indent}    } catch (const InstantPartNonFinite& error) {`,
                `${indent}        throw ${rejection}(error.what());`,
                `${indent}    } catch (const InstantNotConverged& error) {`,
                `${indent}        throw ${rejection}(error.what());`,
                `${indent}    }`
            ] : rejects ? [
                `${indent}    try {`,
                `${indent}        konjugate::integrators::solveInstantBlock(view, instantKept[block], kind, instantSettings, final);`,
                `${indent}    } catch (const InstantPartNonFinite& error) {`,
                `${indent}        if (kind == konjugate::integrators::InstantSolve::stage) throw ${rejection}(error.what());`,
                `${indent}        throw;`,
                `${indent}    } catch (const InstantNotConverged& error) {`,
                `${indent}        if (kind == konjugate::integrators::InstantSolve::stage) throw ${rejection}(error.what());`,
                `${indent}        throw;`,
                `${indent}    }`
            ] : [`${indent}    konjugate::integrators::solveInstantBlock(view, instantKept[block], kind, instantSettings, final);`])
        ]),
        ...fn('instantSolveAll', 'konjugate::integrators::InstantSolve kind, double time, std::vector<double>& values', [
            `${indent}    for (auto& final : instantFinal) final.clear();`,
            ...(held ? [`${indent}    std::fill(instantHeldSet.begin(), instantHeldSet.end(), 0);`] : []),
            `${indent}    for (std::size_t block = 0; block < instantBlockStates.size(); ++block) instantSolveBlock(block, kind, time, values, instantFinal[block]);`
        ]),
        ...fn('instantAccept', 'konjugate::integrators::InstantSolve kind, double time, std::vector<double>& values, bool solve', [
            `${indent}    if (solve) instantSolveAll(kind, time, values);`,
            `${indent}    else for (auto& final : instantFinal) final.clear();`,
            `${indent}    for (std::size_t block = 0; block < instantBlockStates.size(); ++block) {`,
            ...viewLines('values', 'time').map((line) => `    ${line}`),
            `${indent}        konjugate::integrators::keepInstantBlock(view, instantKept[block], instantSettings, instantFinal[block]);`,
            `${indent}    }`
        ]),
        // An FMU's state given back: each block's residual where it was kept (instantKeptState), carried in the FMU state, and each block
        // kept again at the states given back with that residual (instantKeepRestored), not one evaluated now: a solve after a value the
        // host set since then sees its residual changed and solves, where one evaluated now would be the point kept to the bit and return
        // the values as they were; given back with nothing changed, the run goes on as the uninterrupted one.
        ...(member ? [
            `${indent}void instantKeptState(std::vector<double>& snapshot) const {`,
            `${indent}    for (std::size_t block = 0; block < instantBlockStates.size(); ++block) {`,
            `${indent}        const auto& kept = instantKept[block];`,
            `${indent}        snapshot.push_back(kept.ready ? 1.0 : 0.0);`,
            `${indent}        for (std::size_t row = 0; row < instantBlockStates[block].size(); ++row) snapshot.push_back(kept.ready && row < kept.residual.size() ? kept.residual[row] : 0.0);`,
            `${indent}    }`,
            `${indent}}`,
            ...fn('instantReadKeptState', 'const std::vector<double>& snapshot, std::size_t& cursor', [
                `${indent}    instantRestoredResiduals_.assign(instantBlockStates.size(), {});`,
                `${indent}    for (std::size_t block = 0; block < instantBlockStates.size(); ++block) {`,
                `${indent}        const bool ready = snapshot[cursor++] != 0.0;`,
                `${indent}        std::vector<double> residual(snapshot.begin() + static_cast<std::ptrdiff_t>(cursor), snapshot.begin() + static_cast<std::ptrdiff_t>(cursor + instantBlockStates[block].size()));`,
                `${indent}        cursor += instantBlockStates[block].size();`,
                `${indent}        if (ready) instantRestoredResiduals_[block] = std::move(residual);`,
                `${indent}    }`
            ]),
            ...fn('instantKeepRestored', 'double time, std::vector<double>& values', [
                `${indent}    for (std::size_t block = 0; block < instantBlockStates.size() && block < instantRestoredResiduals_.size(); ++block) {`,
                `${indent}        if (instantRestoredResiduals_[block].empty()) {`,
                `${indent}            instantKept[block].ready = false;`,
                `${indent}            continue;`,
                `${indent}        }`,
                ...viewLines('values', 'time').map((line) => `    ${line}`),
                `${indent}        instantFinal[block] = std::move(instantRestoredResiduals_[block]);`,
                `${indent}        konjugate::integrators::keepInstantBlock(view, instantKept[block], instantSettings, instantFinal[block]);`,
                `${indent}    }`,
                `${indent}    instantRestoredResiduals_.clear();`
            ]),
            `${indent}std::vector<std::vector<double>> instantRestoredResiduals_;`
        ] : [])
    ];
}

// The events a whole-model method with error control is given beside algebraic states (the engine's ProgramStepEvents): its own events, or
// none, and at every step it accepts the instant system solved and kept at the step's end, which the next step's solves start from.
// `onRestart` the mass-matrix form's: where the method starts again with no event located (a schedule's corner), the algebraic states are
// found again there.
export const cppInstantStepEvents = `template <typename Inner, typename Accepted>
struct InstantStepEvents {
    Inner& inner;
    Accepted& onAccepted;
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
    bool reset(double time, std::vector<double>& states) { return konjugate::integrators::resetAtEvent(inner, time, states); }
    std::function<bool(double, std::vector<double>&)> onRestart{};
    bool restarting(double time, std::vector<double>& states) { return onRestart ? onRestart(time, states) : false; }
};
`;

// The stiff methods' exact Jacobian beside algebraic states: before the terms, each exact block's chains, g_w dw/dx = -g_x and g_w dw/dt = -g_t
// at the Jacobian's point (`values`, the stage's states with the algebraic states found, at `time`), g_x carried through the chains of the
// blocks before it, solved by instantSolve.hpp's solveInstantSystem (solveImplicit in evaluateExactJacobian, engine/src/jacobianAssembly.cpp):
// every derivative of the block's rows in the engine's order, into the matrix (by a member), the right-hand side (by a column or through a
// chain) or its time column. Into `jacobianChains[chain]` (per column of the chain) and `jacobianChainTime` (empty until the first block).
export function cppChainSolveLines(model, exact, { emit, indent = '        ', values = 'values', time = 'stepTime' }) {
    if (!exact?.blockSolves?.length) return [];
    const lines = [];
    for (const solve of exact.blockSolves) {
        const block = model.instant.blocks[solve.block];
        const members = new Map(block.unknowns.map((state, member) => [state, member]));
        const width = solve.columns.length + 1;
        const at = (column) => solve.columns.indexOf(column);
        lines.push(`${indent}{`, `${indent}    std::vector<konjugate::integrators::RowDerivative> chainMatrix;`, `${indent}    std::vector<double> chainRight(${solve.size * width}, 0.0);`);
        for (const term of block.allTerms) {
            const latchedValue = emit(term.expression, instantSymbolTexts(term.symbols, 'cpp', values, time));
            const value = term.plain ? `(instantLatched ? (${latchedValue}) : (${term.plain.expression ? emit(term.plain.expression, instantSymbolTexts(term.plain.symbols, 'cpp', values, time)) : '0.0'}))` : latchedValue;
            const head = `${indent}    { const double value = ${term.negate ? `-(${value})` : value}; `;
            if (term.state === null) {
                lines.push(`${head}chainRight[${term.row * width + solve.columns.length}] -= value; }`);
            } else if (members.has(term.state)) {
                lines.push(`${head}chainMatrix.push_back({${term.row}, ${members.get(term.state)}, value}); }`);
            } else if (exact.position[term.state] >= 0) {
                lines.push(`${head}chainRight[${term.row * width + at(exact.position[term.state])}] -= value; }`);
            } else if (exact.chainOfState.has(term.state)) {
                const chain = exact.chainOfState.get(term.state);
                const read = exact.chains[chain];
                lines.push(`${head}`);
                read.columns.forEach((column, k) => lines.push(`${indent}        chainRight[${term.row * width + at(column)}] -= value * jacobianChains[${chain}][${k}];`));
                lines.push(`${indent}        if (!jacobianChainTime.empty()) chainRight[${term.row * width + solve.columns.length}] -= value * jacobianChainTime[${chain}];`, `${indent}    }`);
            }
        }
        lines.push(
            `${indent}    if (!konjugate::integrators::solveInstantSystem(${solve.size}, chainMatrix, chainRight, ${width})) throw std::runtime_error("The equations of algebraic states cannot be solved at the Jacobian's point.");`,
            `${indent}    if (jacobianChainTime.empty()) jacobianChainTime.assign(${exact.chains.length}, 0.0);`,
            ...block.unknowns.flatMap((_state, member) => [
                ...solve.columns.map((_column, k) => `${indent}    jacobianChains[${solve.firstChain + member}][${k}] = chainRight[${member * width + k}];`),
                `${indent}    jacobianChainTime[${solve.firstChain + member}] = chainRight[${member * width + solve.columns.length}];`
            ]),
            `${indent}}`
        );
    }
    return lines;
}

// The same in Python (solve_instant_system from the Newton block's port).
export function pythonChainSolveLines(model, exact, { emit, indent = '        ', values = 'values', time = 'step_time' }) {
    if (!exact?.blockSolves?.length) return [];
    const lines = [];
    for (const solve of exact.blockSolves) {
        const block = model.instant.blocks[solve.block];
        const members = new Map(block.unknowns.map((state, member) => [state, member]));
        const width = solve.columns.length + 1;
        const at = (column) => solve.columns.indexOf(column);
        lines.push(`${indent}chain_matrix = []`, `${indent}chain_right = [0.0] * ${solve.size * width}`);
        // i18n-ignore-start: Python lines of the exported program, its one message in the program's own English
        for (const term of block.allTerms) {
            const latchedExpression = emit(term.expression, instantSymbolTexts(term.symbols, 'python', values, time));
            const expression = term.plain ? `((${latchedExpression}) if instant_latched[0] is not None else (${term.plain.expression ? emit(term.plain.expression, instantSymbolTexts(term.plain.symbols, 'python', values, time)) : '0.0'}))` : latchedExpression;
            // math raising where C++ gives an infinity or NaN: NaN, as C++ carries it into the chain's solve.
            lines.push(`${indent}try:`, `${indent}    value = ${term.negate ? `-(${expression})` : expression}`, `${indent}except (OverflowError, ValueError):`, `${indent}    value = math.nan`);
            if (term.state === null) {
                lines.push(`${indent}chain_right[${term.row * width + solve.columns.length}] -= value`);
            } else if (members.has(term.state)) {
                lines.push(`${indent}chain_matrix.append((${term.row}, ${members.get(term.state)}, value))`);
            } else if (exact.position[term.state] >= 0) {
                lines.push(`${indent}chain_right[${term.row * width + at(exact.position[term.state])}] -= value`);
            } else if (exact.chainOfState.has(term.state)) {
                const chain = exact.chainOfState.get(term.state);
                exact.chains[chain].columns.forEach((column, k) => lines.push(`${indent}chain_right[${term.row * width + at(column)}] -= value * jacobian_chains[${chain}][${k}]`));
                lines.push(`${indent}if jacobian_chain_time:`, `${indent}    chain_right[${term.row * width + solve.columns.length}] -= value * jacobian_chain_time[${chain}]`);
            }
        }
        lines.push(
            `${indent}if not solve_instant_system(${solve.size}, chain_matrix, chain_right, ${width}):`,
            `${indent}    raise RuntimeError("The equations of algebraic states cannot be solved at the Jacobian's point.")`,
            `${indent}if not jacobian_chain_time:`,
            `${indent}    jacobian_chain_time.extend([0.0] * ${exact.chains.length})`,
            ...block.unknowns.flatMap((_state, member) => [
                ...solve.columns.map((_column, k) => `${indent}jacobian_chains[${solve.firstChain + member}][${k}] = chain_right[${member * width + k}]`),
                `${indent}jacobian_chain_time[${solve.firstChain + member}] = chain_right[${member * width + solve.columns.length}]`
            ])
        );
        // i18n-ignore-end
    }
    return lines;
}

// The same block, its errors and the events a method with error control is given, in a Python program with algebraic states: written once,
// after the Newton block's port (instantSolvePython).
// i18n-ignore-start: Python a program raises, its messages in the exported program's own English
export const pythonInstantClasses = `class InstantPartNonFinite(RuntimeError):
    """A part of an algebraic state's equation giving no number: under Adaptive and Stiff, within a step, the step is rejected."""


class InstantNotConverged(RuntimeError):
    """A solve not converging: under Adaptive and Stiff, within a step, the step is rejected; anywhere else the run stops."""


class InstantBlockView:
    """A block of the instant system as the Newton block's port solves it: its unknowns' places in \`values\`, which its residual writes them
    into and reads, at \`time\`."""

    def __init__(self, index, states, values, time, residual_of, entries_of, names):
        self.index = index
        self.states = states
        self.values = values
        self.time = time
        self.residual_of = residual_of
        self.entries_of = entries_of
        self.names = names

    def size(self):
        return len(self.states)

    def state(self, unknown):
        return self.states[unknown]

    def value(self, unknown):
        return self.values[self.states[unknown]]

    def implicit_row(self, _row):
        return True

    def residual(self, y, r):
        self.residual_of(self.index, self.values, self.time, y, r)

    def residual_trial(self, y, r):
        into = [0.0] * len(r)
        try:
            self.residual_of(self.index, self.values, self.time, y, into)
        except InstantPartNonFinite:
            return False
        for value in into:
            if not math.isfinite(value):
                return False
        r[:] = into
        return True

    def entries(self, out):
        self.entries_of(self.index, self.values, self.time, out)

    def refreshed(self):
        pass

    def singular(self):
        raise RuntimeError(f"The equations of {self.names} cannot be solved at t = {self.time} s: their matrix is singular there.")

    def not_converged(self, _r, tries, _kind):
        raise InstantNotConverged(f"The equations of {self.names} were not solved within {tries} tries at t = {self.time} s.")


class InstantStepEvents:
    """The events a whole-model method with error control is given beside algebraic states: the inner events (the switching conditions,
    with the resets at the events located) or None, and at every step it accepts the instant system solved and kept at the step's end (then
    the programs advanced); \`restarting\` the mass-matrix form's (the algebraic states found again where the method starts over with no
    event), or None."""

    def __init__(self, accepted, restarting=None, inner=None):
        self.on_accepted = accepted
        self.on_restart = restarting
        self.inner = inner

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

    def reset(self, time, states):
        reset = getattr(self.inner, "reset", None)
        return bool(reset(time, states)) if reset is not None else False

    def restarting(self, time, states):
        return bool(self.on_restart(time, states)) if self.on_restart is not None else False
`;
// i18n-ignore-end

// The instant system's declarations in a Python program's run() (before the start's solve), as cppInstantLines writes them in C++:
// instant_solve_block(block, kind, time, values) (returns the residual it ended with), instant_solve_all(kind, time, values) and
// instant_accept(kind, time, values, solve).
export function pythonInstantLines(model, settings, { rejects, emit, doubleLiteral, programs = null }) {
    const { blocks } = model.instant;
    const held = heldPartsOf(model).length;
    const indent = '    ';
    const branch = (blockIndex) => `${indent}    ${blockIndex === 0 ? 'if' : 'elif'} block == ${blockIndex}:`;
    const residualCases = blocks.flatMap((block, blockIndex) => [
        branch(blockIndex),
        ...block.unknowns.map((index, unknown) => `${indent}        values[${index}] = y[${unknown}]`),
        ...block.rowParts.flatMap((parts, row) => parts.flatMap((part, position) => [
            `${indent}        # ${part.entityLabel}`,
            ...(part.derivedComments ?? []).map((line) => `${indent}        # ${line}`),
            // math.exp, math.log, math.sqrt and math.pow raise where C++ gives an infinity or NaN: taken as NaN, so the part is refused as
            // C++ refuses it (a trial point halved, a stage's step rejected) rather than ending the program.
            ...(part.implementation ? programs.residual(part, `${indent}        `) : [
                `${indent}        try:`,
                `${indent}            part = ${pythonPartValue(part, emit)}`,
                `${indent}        except (OverflowError, ValueError):`,
                `${indent}            part = math.nan`
            ]),
            part.negate ? `${indent}        part = -part` : null,
            `${indent}        if not math.isfinite(part):`,
            `${indent}            raise InstantPartNonFinite(${quoted(`A part of ${stateLabel(model, block.rows[row])}'s equation gave a value that is not a number at t = `)} + str(instant_time) + " s.")`,
            `${indent}        r[${row}] ${position === 0 ? '=' : '+='} part`
        ].filter((line) => line !== null)))
    ]);
    // A derivative math raises on taken as NaN, as C++ gives one that is not finite (the matrix then refused as singular, as C++ refuses it).
    const entryLines = (terms, at) => (terms.length ? terms.flatMap((term) => [
        `${at}try:`,
        `${at}    value = ${emit(term.expression, instantSymbolTexts(term.symbols, 'python', 'values', 'instant_time'))}`,
        `${at}except (OverflowError, ValueError):`,
        `${at}    value = math.nan`,
        `${at}out.append((${term.row}, ${term.column}, ${term.negate ? '-value' : 'value'}))`
    ]) : [`${at}pass`]);
    const entryCases = blocks.flatMap((block, blockIndex) => [
        branch(blockIndex),
        ...(block.latched ? [
            `${indent}        if instant_latched[0] is not None:`,
            ...entryLines(block.derivatives, `${indent}            `),
            `${indent}        else:`,
            ...entryLines(block.plainDerivatives, `${indent}            `)
        ] : entryLines(block.derivatives, `${indent}        `)),
        ...(block.programPart ? programs.entries(block, `${indent}        `) : [])
    ]);
    return [
        `${indent}# The instant system (docs/proposals/algebraicConstraints.md): the algebraic and found states, solved in ${blocks.length} block${blocks.length === 1 ? '' : 's'} in the`,
        `${indent}# engine's order by the Newton block's port, each from its values and matrix kept at the last accepted point.`,
        `${indent}instant_settings = InstantSettings(${settings.errorControlled ? 'True' : 'False'}, ${doubleLiteral(settings.relative)}, [${settings.absolute.map(doubleLiteral).join(', ')}],`,
        `${indent}                                   [${settings.own.join(', ')}], ${doubleLiteral(settings.tolerance)}, ${settings.iterationLimit})`,
        ...(blocks.some((block) => block.latched) ? [`${indent}instant_latched = [None]`] : []),
        `${indent}instant_block_states = [${blocks.map((block) => `[${block.unknowns.join(', ')}]`).join(', ')}]`,
        `${indent}instant_block_names = [${blocks.map((block) => quoted(blockNames(model, block))).join(', ')}]`,
        `${indent}instant_kept = [InstantKept() for _ in range(${blocks.length})]`,
        `${indent}instant_final = [None] * ${blocks.length}`,
        ...(held ? [`${indent}instant_held = [None] * ${held}`] : []),
        '',
        `${indent}# Each block's rows at \`y\`, its unknowns written into \`values\` first: each row the sum of its state's parts, in the engine's order.`,
        `${indent}def instant_residual(block, values, instant_time, y, r):`,
        ...residualCases,
        '',
        `${indent}# Each block's matrix at \`values\`: every part's derivative by each of the block's unknowns it reads, in the engine's order.`,
        `${indent}def instant_entries(block, values, instant_time, out):`,
        `${indent}    del out[:]`,
        ...entryCases,
        '',
        `${indent}def instant_solve_block(block, kind, time, values):`,
        `${indent}    view = InstantBlockView(block, instant_block_states[block], values, time, instant_residual, instant_entries, instant_block_names[block])`,
        ...(rejects ? [
            `${indent}    try:`,
            `${indent}        return solve_instant_block(view, instant_kept[block], kind, instant_settings)`,
            `${indent}    except (InstantPartNonFinite, InstantNotConverged) as error:`,
            `${indent}        if kind == INSTANT_STAGE:`,
            `${indent}            raise StageRejected(str(error))`,
            `${indent}        raise`
        ] : [`${indent}    return solve_instant_block(view, instant_kept[block], kind, instant_settings)`]),
        '',
        `${indent}def instant_solve_all(kind, time, values):`,
        `${indent}    for block in range(${blocks.length}):`,
        `${indent}        instant_final[block] = None`,
        ...(held ? [`${indent}    instant_held[:] = [None] * ${held}`] : []),
        `${indent}    for block in range(${blocks.length}):`,
        `${indent}        instant_final[block] = instant_solve_block(block, kind, time, values)`,
        '',
        `${indent}def instant_accept(kind, time, values, solve):`,
        `${indent}    if solve:`,
        `${indent}        instant_solve_all(kind, time, values)`,
        `${indent}    else:`,
        `${indent}        for block in range(${blocks.length}):`,
        `${indent}            instant_final[block] = None`,
        `${indent}    for block in range(${blocks.length}):`,
        `${indent}        view = InstantBlockView(block, instant_block_states[block], values, time, instant_residual, instant_entries, instant_block_names[block])`,
        `${indent}        keep_instant_block(view, instant_kept[block], instant_settings, instant_final[block])`,
        `${indent}        instant_final[block] = None`,
        ''
    ];
}

// ---- Index reduction's projection written into a program (engine/src/indexReduction.cpp, stage 7) ----

// Written once, after the Newton block (instantSolve.hpp), into a C++ program whose model was reduced: projectOntoDerivedConditions,
// levelCorrection and derivedConditionViolation as the engine works them out, the same statements in the same order, over a view of the
// model's derived conditions (DerivedView: the constraints at each level, the states each level moves, each constraint's states it is
// differentiated by, its value and its derivatives as the program's own functions).
export const cppDerivedProjection = `// Index reduction (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce): the derived conditions the Rate states
// are projected onto, level by level, each moving its states the least distance weighted by the instant system's scale rule
// (engine/src/indexReduction.cpp, projectOntoDerivedConditions).
struct DerivedProjectionFailed : std::runtime_error { using std::runtime_error::runtime_error; };

// std::pow called at run time, as the engine's evaluation calls it: a literal exponent 2 kept from the compiler, which would multiply instead
// and round differently where the library's pow is not correctly rounded.
inline double derivedPow(double base, double exponent) {
    volatile double kept = exponent;
    return std::pow(base, kept);
}

template <typename Value, typename Derivative>
struct DerivedView {
    const std::vector<std::vector<std::size_t>>& levelConstraints;
    const std::vector<std::vector<std::size_t>>& levelMoves;
    const std::vector<std::vector<std::size_t>>& byState;
    const char* const* levelNames;
    std::size_t stateCount;
    Value& value;
    Derivative& derivative;
};

// One level's minimum-norm correction at \`states\`: dx = -W J^T (J W J^T)^-1 G over \`moves\` (W the weights squared). False when J W J^T is
// singular. \`size\` receives the largest |dx| / scale.
template <typename Derived>
bool derivedLevelCorrection(Derived& derived, std::size_t level, const std::vector<std::size_t>& moves, const std::vector<double>& states, double time,
                           const konjugate::integrators::InstantSettings& settings, std::vector<double>& correction, std::vector<double>& weights,
                           double& size, bool absoluteOnly, const std::vector<double>* anchor = nullptr) {
    constexpr std::size_t none = std::numeric_limits<std::size_t>::max();
    const auto& constraints = derived.levelConstraints[level];
    const auto rows = constraints.size();
    std::vector<std::size_t> columnOf(derived.stateCount, none);
    for (std::size_t column = 0; column < moves.size(); ++column) columnOf[moves[column]] = column;
    weights.resize(moves.size());
    std::vector<double> scales(moves.size());
    for (std::size_t column = 0; column < moves.size(); ++column) {
        scales[column] = konjugate::integrators::instantScale(settings, moves[column], states[moves[column]]);
        const double weight = absoluteOnly ? konjugate::integrators::instantScale(settings, moves[column], 0.0) : scales[column];
        weights[column] = weight * weight;
    }
    std::vector<double> jacobian(rows * moves.size(), 0.0);
    std::vector<double> residual(rows);
    for (std::size_t row = 0; row < rows; ++row) {
        const auto constraint = constraints[row];
        residual[row] = derived.value(constraint, states, time);
        const auto& byState = derived.byState[constraint];
        for (std::size_t at = 0; at < byState.size(); ++at) {
            const auto column = columnOf[byState[at]];
            if (column == none) continue;
            jacobian[row * moves.size() + column] = derived.derivative(constraint, at, states, time);
        }
    }
    std::vector<konjugate::integrators::RowDerivative> matrix;
    for (std::size_t a = 0; a < rows; ++a) {
        for (std::size_t b = 0; b < rows; ++b) {
            double sum = 0;
            for (std::size_t column = 0; column < moves.size(); ++column) {
                sum += jacobian[a * moves.size() + column] * weights[column] * jacobian[b * moves.size() + column];
            }
            if (sum != 0) matrix.push_back({a, b, sum});
        }
    }
    // With an anchor (the start's), the constraint linearised here met at the point nearest the anchor, whose fixed point is the nearest
    // point on the constraints (levelCorrection).
    if (anchor) {
        for (std::size_t row = 0; row < rows; ++row) {
            for (std::size_t column = 0; column < moves.size(); ++column) {
                residual[row] += jacobian[row * moves.size() + column] * ((*anchor)[column] - states[moves[column]]);
            }
        }
    }
    // At the start, a constraint no state marked starts near reaches is left out; the start's check refuses it when it does not hold.
    if (absoluteOnly) {
        for (std::size_t row = 0; row < rows; ++row) {
            bool reached = false;
            for (std::size_t column = 0; column < moves.size() && !reached; ++column) reached = jacobian[row * moves.size() + column] != 0.0;
            if (!reached) matrix.push_back({row, row, 1.0});
        }
    }
    auto multipliers = residual;
    if (!konjugate::integrators::solveInstantSystem(rows, matrix, multipliers, 1)) return false;
    correction.assign(moves.size(), 0.0);
    size = 0;
    for (std::size_t column = 0; column < moves.size(); ++column) {
        double sum = 0;
        for (std::size_t row = 0; row < rows; ++row) sum += jacobian[row * moves.size() + column] * multipliers[row];
        correction[column] = (anchor ? (*anchor)[column] - states[moves[column]] : 0.0) - weights[column] * sum;
        if (!std::isfinite(correction[column])) return false;
        size = std::max(size, std::abs(correction[column]) / scales[column]);
    }
    return true;
}

template <typename Derived>
std::vector<std::size_t> derivedMovesAt(const Derived& derived, std::size_t level, const std::vector<unsigned char>* allowed) {
    std::vector<std::size_t> moves;
    for (const auto state : derived.levelMoves[level]) if (!allowed || (state < allowed->size() && (*allowed)[state])) moves.push_back(state);
    return moves;
}

template <typename Derived>
[[noreturn]] void derivedProjectionFailed(const Derived& derived, std::size_t level, double time, bool singular) {
    throw DerivedProjectionFailed("At t = " + std::to_string(time) + ", the states could not be moved back onto " + derived.levelNames[level] +
        (singular ? ": at this point the constraints do not decide which way to move them (a rod of zero length, or two that coincide)."
                  : ": moving them the least distance did not settle.") + " Check the start values and the constraints' lengths.");
}

// \`states\` projected onto every derived condition, level by level; \`allowed\` (by state), when given, limits what may move (the start's
// states marked starts near). Whether anything moved.
template <typename Derived>
bool projectOntoDerived(Derived& derived, std::vector<double>& states, double time, const konjugate::integrators::InstantSettings& settings,
                       const std::vector<unsigned char>* allowed = nullptr) {
    const double threshold = konjugate::integrators::instantThreshold(settings);
    bool moved = false;
    std::vector<double> correction, weights;
    for (std::size_t level = 0; level < derived.levelConstraints.size(); ++level) {
        const auto moves = derivedMovesAt(derived, level, allowed);
        if (moves.empty()) continue;
        bool levelMoved = false;
        // At the start, where the level began: each correction is taken from it.
        std::vector<double> entry;
        if (allowed) for (const auto state : moves) entry.push_back(states[state]);
        for (std::size_t iteration = 0;; ++iteration) {
            double size = 0;
            if (!derivedLevelCorrection(derived, level, moves, states, time, settings, correction, weights, size, allowed != nullptr, allowed ? &entry : nullptr)) {
                derivedProjectionFailed(derived, level, time, true);
            }
            if (iteration == 0 && size <= threshold) break;
            for (std::size_t column = 0; column < moves.size(); ++column) states[moves[column]] += correction[column];
            levelMoved = true;
            if (size <= threshold) break;
            if (iteration + 1 >= 20) derivedProjectionFailed(derived, level, time, false);
        }
        if (levelMoved) moved = true;
    }
    return moved;
}

// The largest weighted violation of the derived conditions at \`states\` (derivedConditionViolation).
template <typename Derived>
double derivedViolation(Derived& derived, const std::vector<double>& states, double time, const konjugate::integrators::InstantSettings& settings) {
    double largest = 0;
    std::vector<double> correction, weights;
    for (std::size_t level = 0; level < derived.levelConstraints.size(); ++level) {
        const auto moves = derivedMovesAt(derived, level, nullptr);
        if (moves.empty()) continue;
        double size = 0;
        if (!derivedLevelCorrection(derived, level, moves, states, time, settings, correction, weights, size, false)) return std::numeric_limits<double>::infinity();
        largest = std::max(largest, size);
    }
    return largest;
}

// A fresh start on the derived conditions (startOntoDerivedConditions): left as it is when it meets them, else the states marked starts near
// (\`startsNear\`, by state; empty when none is) moved the least distance that does; refused (\`refusal\`) when they cannot be.
template <typename Derived>
void derivedStart(Derived& derived, std::vector<double>& states, double time, const konjugate::integrators::InstantSettings& settings,
                 const std::vector<unsigned char>& startsNear, const char* refusal) {
    const double threshold = konjugate::integrators::instantThreshold(settings);
    if (derivedViolation(derived, states, time, settings) <= threshold) return;
    const auto before = states;
    bool met = false;
    if (!startsNear.empty()) {
        try {
            projectOntoDerived(derived, states, time, settings, &startsNear);
            met = derivedViolation(derived, states, time, settings) <= threshold;
        } catch (const DerivedProjectionFailed&) {
            met = false;
        }
    }
    if (!met) {
        states = before;
        throw std::runtime_error(refusal);
    }
}
`;

// i18n-ignore-start: Python of the exported program, its messages in the program's own English
export const pythonDerivedProjection = `class DerivedProjectionFailed(RuntimeError):
    """The Rate states could not be moved back onto a level of the derived conditions (index reduction)."""


class DerivedView:
    """A reduced model's derived conditions: the constraints at each level, the states each level moves, each constraint's states it is
    differentiated by, its value and its derivatives (the program's own functions), the levels' names for a failure."""

    def __init__(self, level_constraints, level_moves, by_state, level_names, state_count, value, derivative):
        self.level_constraints = level_constraints
        self.level_moves = level_moves
        self.by_state = by_state
        self.level_names = level_names
        self.state_count = state_count
        self.value = value
        self.derivative = derivative


def derived_level_correction(derived, level, moves, states, time, settings, absolute_only, anchor=None):
    """One level's minimum-norm correction at \`states\` (levelCorrection): (correction, weights, size), or None when J W J^T is singular."""
    constraints = derived.level_constraints[level]
    rows = len(constraints)
    width = len(moves)
    column_of = {state: column for column, state in enumerate(moves)}
    scales = [instant_scale(settings, state, states[state]) for state in moves]
    weights = []
    for column, state in enumerate(moves):
        weight = instant_scale(settings, state, 0.0) if absolute_only else scales[column]
        weights.append(weight * weight)
    jacobian = [0.0] * (rows * width)
    residual = [0.0] * rows
    for row, constraint in enumerate(constraints):
        residual[row] = derived.value(constraint, states, time)
        for at, state in enumerate(derived.by_state[constraint]):
            column = column_of.get(state)
            if column is None:
                continue
            jacobian[row * width + column] = derived.derivative(constraint, at, states, time)
    matrix = []
    for a in range(rows):
        for b in range(rows):
            total = 0.0
            for column in range(width):
                total += jacobian[a * width + column] * weights[column] * jacobian[b * width + column]
            if total != 0:
                matrix.append((a, b, total))
    # With an anchor (the start's), the constraint linearised here met at the point nearest the anchor (levelCorrection).
    if anchor is not None:
        for row in range(rows):
            for column in range(width):
                residual[row] += jacobian[row * width + column] * (anchor[column] - states[moves[column]])
    # At the start, a constraint no state marked starts near reaches is left out; the start's check refuses it when it does not hold.
    if absolute_only:
        for row in range(rows):
            if not any(jacobian[row * width + column] != 0.0 for column in range(width)):
                matrix.append((row, row, 1.0))
    multipliers = list(residual)
    if not solve_instant_system(rows, matrix, multipliers, 1):
        return None
    correction = [0.0] * width
    size = 0.0
    for column in range(width):
        total = 0.0
        for row in range(rows):
            total += jacobian[row * width + column] * multipliers[row]
        correction[column] = ((anchor[column] - states[moves[column]]) if anchor is not None else 0.0) - weights[column] * total
        if not math.isfinite(correction[column]):
            return None
        size = max(size, abs(correction[column]) / scales[column])
    return correction, weights, size


def derived_moves_at(derived, level, allowed):
    return [state for state in derived.level_moves[level] if allowed is None or (state < len(allowed) and allowed[state])]


def derived_projection_failed(derived, level, time, singular):
    why = (": at this point the constraints do not decide which way to move them (a rod of zero length, or two that coincide)." if singular
           else ": moving them the least distance did not settle.")
    raise DerivedProjectionFailed(f"At t = {time:f}, the states could not be moved back onto {derived.level_names[level]}{why} Check the start values and the constraints' lengths.")


def project_onto_derived(derived, states, time, settings, allowed=None):
    """\`states\` projected onto every derived condition, level by level (projectOntoDerivedConditions); whether anything moved."""
    threshold = instant_threshold(settings)
    moved = False
    for level in range(len(derived.level_constraints)):
        moves = derived_moves_at(derived, level, allowed)
        if not moves:
            continue
        iteration = 0
        entry = [states[state] for state in moves] if allowed is not None else None
        while True:
            found = derived_level_correction(derived, level, moves, states, time, settings, allowed is not None, entry)
            if found is None:
                derived_projection_failed(derived, level, time, True)
            correction, _weights, size = found
            if iteration == 0 and size <= threshold:
                break
            for column, state in enumerate(moves):
                states[state] += correction[column]
            moved = True
            if size <= threshold:
                break
            if iteration + 1 >= 20:
                derived_projection_failed(derived, level, time, False)
            iteration += 1
    return moved


def derived_violation(derived, states, time, settings):
    """The largest weighted violation of the derived conditions at \`states\` (derivedConditionViolation)."""
    largest = 0.0
    for level in range(len(derived.level_constraints)):
        moves = derived_moves_at(derived, level, None)
        if not moves:
            continue
        found = derived_level_correction(derived, level, moves, states, time, settings, False)
        if found is None:
            return math.inf
        largest = max(largest, found[2])
    return largest


def derived_start(derived, states, time, settings, starts_near, refusal):
    """A fresh start on the derived conditions (startOntoDerivedConditions): the states marked starts near moved, or the start refused."""
    threshold = instant_threshold(settings)
    if derived_violation(derived, states, time, settings) <= threshold:
        return
    before = list(states)
    met = False
    if starts_near:
        try:
            project_onto_derived(derived, states, time, settings, starts_near)
            met = derived_violation(derived, states, time, settings) <= threshold
        except DerivedProjectionFailed:
            met = False
    if not met:
        states[:] = before
        raise RuntimeError(refusal)
`;
// i18n-ignore-end

// Names joined as the engine's messages join them: "a", "a and b", "a, b and c".
function joinedNames(names) {
    if (names.length <= 1) return names.join('');
    return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`; // i18n-ignore: written into the exported program's own English messages, as the engine's stderr is
}

// What a reduced model's projection needs, worked out once: per level its constraints, the states it moves and its name (its equations',
// the first three), each constraint's states it is differentiated by, which states start near, and the start's refusal.
export function derivedTables(model) {
    const reduction = model.instant.reduction;
    const levelNames = reduction.levelConstraints.map((constraints) => {
        const labels = [];
        for (const index of constraints) {
            const label = reduction.equationLabels[reduction.derived[index].equation];
            if (!labels.includes(label)) labels.push(label);
        }
        return joinedNames(labels.slice(0, 3));
    });
    const startsNear = new Array(model.globalStateCount).fill(0);
    let anyNear = false;
    for (const record of model.stateRecord.values()) {
        if (record.state.initialValueFixed === false) {
            startsNear[record.globalIndex] = 1;
            anyNear = true;
        }
    }
    const labels = [];
    for (const label of reduction.equationLabels) if (!labels.includes(label)) labels.push(label);
    const read = [...new Set(reduction.levelMoves.flat())].sort((left, right) => left - right);
    const readNames = read.map((index) => reduction.stateLabel(index));
    const stateList = readNames.length <= 3 ? joinedNames(readNames) : `${readNames.slice(0, 3).join(', ')} and ${readNames.length - 3} ${readNames.length - 3 === 1 ? 'other' : 'others'}`;
    const refusal = `The start values of ${stateList} do not meet ${joinedNames(labels.slice(0, 3))} and what follows from it in time (its rate and, for a position, its speed), and ${anyNear ? 'the states marked starts near cannot be moved to meet them' : 'none of them is marked starts near, so none may be moved'}. Change the start values, or mark the states that may move as starts near.`;
    return { reduction, levelNames, startsNear: anyNear ? startsNear : [], refusal };
}

// A reduced model's derived conditions in a C++ program's main (after the instant system's declarations), or as an FMU model's members
// (`member`): the tables, each constraint's value and derivatives as functions of the states and the time, and
//   instantProject(time, values)       the states projected onto the derived conditions (whether any moved),
//   instantProjectStart(time, values)  a fresh start moved onto them through its states marked starts near, or refused.
// An FMU's start projection run again (settle(), before the first step, after a host sets a value): every state marked starts near put back
// at the file's start first, so the start moves from the file's values under the new parameters, as the engine's run with them would; the
// states a host sets (`hostSet`, their global indexes) left as set. Then the projection, whose refusal for a combination a host is still
// setting part way is kept (`refusal`, a member) and thrown at the first step, unless a later setting meets it; with `accept`, the
// start's solve after it. `indent`: the lines' own.
export function cppFmuStartProjectionLines(model, { hostSet = new Set(), indent = '        ', accept, doubleLiteral }) {
    const restore = [...model.stateRecord.values()]
        .filter((record) => record.state.initialValueFixed === false && Number.isInteger(record.globalIndex) && !hostSet.has(record.globalIndex))
        .sort((left, right) => left.globalIndex - right.globalIndex)
        .map((record) => `${indent}state_[${record.globalIndex}] = ${doubleLiteral(Number(record.state.initialValue ?? 0))};`);
    return [
        ...restore,
        `${indent}startRefusal_.clear();`,
        `${indent}try {`,
        `${indent}    instantProjectStart(startTime_, state_);`,
        `${indent}} catch (const std::runtime_error& error) {`,
        `${indent}    startRefusal_ = error.what();`,
        `${indent}}`,
        `${indent}if (startRefusal_.empty()) ${accept}`
    ];
}

export function cppDerivedLines(model, { emit, member = false }) {
    const { reduction, levelNames, startsNear, refusal } = derivedTables(model);
    const indent = '    ';
    const texts = instantSymbolTexts(reduction.info, 'cpp', 'values', 'time');
    const list = (rows) => `{ ${rows.map((row) => `{ ${row.join(', ')} }`).join(', ')} }`;
    const valueCases = reduction.derived.flatMap((derived, index) => [`${indent}        case ${index}: return ${emit(derived.value, texts)};`]);
    const derivativeCases = reduction.derived.flatMap((derived, index) => [
        `${indent}        case ${index}:`,
        `${indent}            switch (at) {`,
        ...derived.byState.map(([, derivative], at) => `${indent}                case ${at}: return ${emit(derivative, texts)};`),
        `${indent}                default: return 0.0;`,
        `${indent}            }`
    ]);
    const fn = (name, type, args, body) => (member
        ? [`${indent}${type} ${name}(${args}) {`, ...body, `${indent}}`]
        : [`${indent}const auto ${name} = [&](${args}) -> ${type} {`, ...body, `${indent}};`]);
    const view = member ? [
        `${indent}    auto value = [this](std::size_t constraint, const std::vector<double>& values, double time) { return derivedValue(constraint, values, time); };`,
        `${indent}    auto derivative = [this](std::size_t constraint, std::size_t at, const std::vector<double>& values, double time) { return derivedDerivative(constraint, at, values, time); };`,
        `${indent}    DerivedView<decltype(value), decltype(derivative)> derived{derivedLevelConstraints, derivedLevelMoves, derivedByState, derivedLevelNames, ${model.globalStateCount}, value, derivative};`
    ] : [];
    return [
        `${indent}// Index reduction: ${reduction.equationLabels.length} equation${reduction.equationLabels.length === 1 ? '' : 's'} differentiated until ${reduction.equationLabels.length === 1 ? 'it reaches' : 'they reach'} an unknown, the states projected onto the`,
        `${indent}// ${reduction.derived.length} derived condition${reduction.derived.length === 1 ? '' : 's'} below, level by level, as the engine projects them.`,
        `${indent}const std::vector<std::vector<std::size_t>> derivedLevelConstraints = ${list(reduction.levelConstraints)};`,
        `${indent}const std::vector<std::vector<std::size_t>> derivedLevelMoves = ${list(reduction.levelMoves)};`,
        `${indent}const std::vector<std::vector<std::size_t>> derivedByState = ${list(reduction.derived.map((derived) => derived.byState.map(([state]) => state)))};`,
        `${indent}const char* const derivedLevelNames[${levelNames.length}] = { ${levelNames.map(quoted).join(', ')} };`,
        `${indent}const std::vector<unsigned char> derivedStartsNear = { ${startsNear.join(', ')} };`,
        ...fn('derivedValue', 'double', 'std::size_t constraint, const std::vector<double>& values, double time', [
            `${indent}    switch (constraint) {`,
            ...valueCases,
            `${indent}        default: return 0.0;`,
            `${indent}    }`
        ]),
        ...fn('derivedDerivative', 'double', 'std::size_t constraint, std::size_t at, const std::vector<double>& values, double time', [
            `${indent}    switch (constraint) {`,
            ...derivativeCases,
            `${indent}        default: return 0.0;`,
            `${indent}    }`
        ]),
        ...(member ? [
            `${indent}bool instantProject(double time, std::vector<double>& values) {`,
            ...view,
            `${indent}    return projectOntoDerived(derived, values, time, instantSettings);`,
            `${indent}}`,
            `${indent}double instantViolation(double time, const std::vector<double>& values) {`,
            ...view,
            `${indent}    return derivedViolation(derived, values, time, instantSettings);`,
            `${indent}}`,
            `${indent}void instantProjectStart(double time, std::vector<double>& values) {`,
            ...view,
            `${indent}    derivedStart(derived, values, time, instantSettings, derivedStartsNear, ${quoted(refusal)});`,
            `${indent}}`
        ] : [
            `${indent}DerivedView<decltype(derivedValue), decltype(derivedDerivative)> derived{derivedLevelConstraints, derivedLevelMoves, derivedByState, derivedLevelNames, ${model.globalStateCount}, derivedValue, derivedDerivative};`,
            `${indent}const auto instantProject = [&](double time, std::vector<double>& values) { return projectOntoDerived(derived, values, time, instantSettings); };`,
            `${indent}const auto instantProjectStart = [&](double time, std::vector<double>& values) { derivedStart(derived, values, time, instantSettings, derivedStartsNear, ${quoted(refusal)}); };`
        ])
    ];
}

// The same in a Python program's run() (after the instant system's declarations): instant_project(time, values) and
// instant_project_start(time, values).
export function pythonDerivedLines(model, { emit }) {
    const { reduction, levelNames, startsNear, refusal } = derivedTables(model);
    const indent = '    ';
    const texts = instantSymbolTexts(reduction.info, 'python', 'values', 'time');
    const list = (rows) => `[${rows.map((row) => `[${row.join(', ')}]`).join(', ')}]`;
    // math raising where C++ gives an infinity or NaN: NaN, as C++ carries it into the projection's solve.
    const guarded = (expression, at) => [`${at}try:`, `${at}    return ${emit(expression, texts)}`, `${at}except (OverflowError, ValueError):`, `${at}    return math.nan`];
    return [
        `${indent}# Index reduction: the states projected onto the ${reduction.derived.length} derived condition${reduction.derived.length === 1 ? '' : 's'} below, level by level, as the engine projects them.`,
        `${indent}def derived_value(constraint, values, time):`,
        ...reduction.derived.flatMap((derived, index) => [`${indent}    ${index === 0 ? 'if' : 'elif'} constraint == ${index}:`, ...guarded(derived.value, `${indent}        `)]),
        `${indent}    return 0.0`,
        '',
        `${indent}def derived_derivative(constraint, at, values, time):`,
        ...reduction.derived.flatMap((derived, index) => [
            `${indent}    ${index === 0 ? 'if' : 'elif'} constraint == ${index}:`,
            ...(derived.byState.length ? derived.byState.flatMap(([, derivative], at) => [`${indent}        ${at === 0 ? 'if' : 'elif'} at == ${at}:`, ...guarded(derivative, `${indent}            `)]) : [`${indent}        pass`])
        ]),
        `${indent}    return 0.0`,
        '',
        `${indent}derived = DerivedView(${list(reduction.levelConstraints)}, ${list(reduction.levelMoves)},`,
        `${indent}                    ${list(reduction.derived.map((derived) => derived.byState.map(([state]) => state)))},`,
        `${indent}                    [${levelNames.map(quoted).join(', ')}], ${model.globalStateCount}, derived_value, derived_derivative)`,
        `${indent}derived_starts_near = [${startsNear.join(', ')}]`,
        '',
        `${indent}def instant_project(time, values):`,
        `${indent}    return project_onto_derived(derived, values, time, instant_settings)`,
        '',
        `${indent}def instant_project_start(time, values):`,
        `${indent}    derived_start(derived, values, time, instant_settings, derived_starts_near, ${quoted(refusal)})`,
        ''
    ];
}

// ---- Settled Updates solved by Newton (docs/proposals/algebraicConstraints.md, Settled Updates solved by Newton; stage 6) ------------------
// A ring of a settling node's own Update terms (numerics.settleRings "solve") found at once, as the engine's solveUpdateRing
// (engine/src/executionPlan.cpp) finds it, line for line: its states u found by Newton's method on u - base - G(u) = 0 from the values the
// ring starts from, the matrix I - dG/du by central differences of the terms reading each state (step cbrt(eps) max(|u|, 1)), solved by
// instantSolve.hpp's solveInstantSystem (the engine's solveConstraintSystem), each correction halved while the residual does not fall (at
// most ten times), converged when no state's last correction exceeds 1e-12 of max(1, |u|), at most 50 iterations or the ring's limit when
// smaller. A ring that does not converge, or whose matrix is singular, keeps its last iterate, as the engine's does (said once on standard
// error, where the engine says ringDidNotSettle). `put` writes an iterate into the states the terms read; `evaluate(step)` gives a term's value.

export const cppUpdateRingSolver = `#include <cstdio>
#include <set>
#include <string>

struct UpdateRingOutcome {
    bool converged = false;
    bool singular = false;
};

template <typename Put, typename Evaluate>
UpdateRingOutcome solveUpdateRing(const std::vector<double>& base, std::vector<double>& values, const std::vector<std::size_t>& columns,
                                  const std::vector<std::vector<std::size_t>>& readers, std::size_t limit, Put&& put, Evaluate&& evaluate) {
    const std::size_t n = values.size();
    // r = u - base - G(u), every term of the ring evaluated at \`at\`.
    const auto residualAt = [&](const std::vector<double>& at, std::vector<double>& residual) {
        put(at);
        residual.assign(n, 0.0);
        for (std::size_t step = 0; step < columns.size(); ++step) residual[columns[step]] -= evaluate(step);
        for (std::size_t index = 0; index < n; ++index) residual[index] += at[index] - base[index];
    };
    const auto size = [&](const std::vector<double>& vector, const std::vector<double>& at) {
        double largest = 0;
        for (std::size_t index = 0; index < n; ++index) {
            const double measured = std::abs(vector[index]) / std::max(1.0, std::abs(at[index]));
            if (!(measured <= largest)) largest = measured;
        }
        return largest;
    };
    UpdateRingOutcome outcome;
    std::vector<double> residual;
    residualAt(values, residual);
    bool converged = size(residual, values) == 0.0;
    std::vector<konjugate::integrators::RowDerivative> entries;
    std::vector<double> plus, trial, trialResidual;
    for (std::size_t iteration = 0; iteration < limit && !converged; ++iteration) {
        // I - dG/du, column by column through the terms reading that state.
        entries.clear();
        for (std::size_t row = 0; row < n; ++row) entries.push_back({row, row, 1.0});
        for (std::size_t j = 0; j < n; ++j) {
            const double step = std::cbrt(std::numeric_limits<double>::epsilon()) * std::max(std::abs(values[j]), 1.0);
            plus.assign(readers[j].size(), 0.0);
            for (const double sign : {1.0, -1.0}) {
                auto at = values;
                at[j] += sign * step;
                put(at);
                for (std::size_t reader = 0; reader < readers[j].size(); ++reader) plus[reader] += sign * evaluate(readers[j][reader]);
            }
            for (std::size_t reader = 0; reader < readers[j].size(); ++reader) entries.push_back({columns[readers[j][reader]], j, -plus[reader] / (2.0 * step)});
        }
        std::vector<double> correction(residual);
        for (auto& entry : correction) entry = -entry;
        if (!konjugate::integrators::solveInstantSystem(n, entries, correction, 1)) {
            outcome.singular = true;
            break;
        }
        // Shortened by halves while the residual does not fall (at most ten times).
        const double before = size(residual, values);
        double fraction = 1.0;
        for (std::size_t halving = 0;; ++halving) {
            trial = values;
            for (std::size_t index = 0; index < n; ++index) trial[index] += fraction * correction[index];
            residualAt(trial, trialResidual);
            const double after = size(trialResidual, trial);
            if ((std::isfinite(after) && after < before) || halving == 10) break;
            fraction *= 0.5;
        }
        double largest = 0;
        for (std::size_t index = 0; index < n; ++index) {
            const double moved = std::abs(trial[index] - values[index]);
            if (!(moved / std::max(1.0, std::abs(trial[index])) <= largest)) largest = moved / std::max(1.0, std::abs(trial[index]));
        }
        values = trial;
        residual = trialResidual;
        converged = largest <= 1e-12;
    }
    put(values);
    outcome.converged = converged;
    return outcome;
}

// Said once a ring in the run (wherever it is solved), as the engine says ringDidNotSettle: its values are its last iterate's.
inline void updateRingNotSettled(const char* names, const UpdateRingOutcome& outcome) {
    static std::set<std::string> said;
    if (outcome.converged || !said.insert(names).second) return;
    std::fprintf(stderr, "warning: the ring of Updates %s solved at once %s; its values are those of its last iterate.\\n", names,
                 outcome.singular ? "has a singular matrix" : "did not settle");
}
`;

export const pythonUpdateRingSolver = `def solve_update_ring(base, values, columns, readers, limit, put, evaluate):
    """A ring of settling Updates solved at once (numerics.settleRings "solve"), as the engine's solveUpdateRing: (converged, singular)."""
    n = len(values)

    def residual_at(at):
        put(at)
        residual = [0.0] * n
        for step in range(len(columns)):
            residual[columns[step]] -= evaluate(step)
        for index in range(n):
            residual[index] += at[index] - base[index]
        return residual

    def size(vector, at):
        largest = 0.0
        for index in range(n):
            measured = abs(vector[index]) / max(1.0, abs(at[index]))
            if not (measured <= largest):
                largest = measured
        return largest

    singular = False
    residual = residual_at(values)
    converged = size(residual, values) == 0.0
    trial = list(values)
    iteration = 0
    while iteration < limit and not converged:
        iteration += 1
        entries = [(row, row, 1.0) for row in range(n)]
        for j in range(n):
            step = _UPDATE_RING_CBRT_EPSILON * max(abs(values[j]), 1.0)
            plus = [0.0] * len(readers[j])
            for sign in (1.0, -1.0):
                at = list(values)
                at[j] += sign * step
                put(at)
                for reader in range(len(readers[j])):
                    plus[reader] += sign * evaluate(readers[j][reader])
            for reader in range(len(readers[j])):
                entries.append((columns[readers[j][reader]], j, -plus[reader] / (2.0 * step)))
        correction = [-entry for entry in residual]
        if not solve_instant_system(n, entries, correction, 1):
            singular = True
            break
        before = size(residual, values)
        fraction = 1.0
        halving = 0
        while True:
            trial = list(values)
            for index in range(n):
                trial[index] += fraction * correction[index]
            trial_residual = residual_at(trial)
            after = size(trial_residual, trial)
            if (math.isfinite(after) and after < before) or halving == 10:
                break
            fraction *= 0.5
            halving += 1
        largest = 0.0
        for index in range(n):
            moved = abs(trial[index] - values[index])
            if not (moved / max(1.0, abs(trial[index])) <= largest):
                largest = moved / max(1.0, abs(trial[index]))
        values[:] = trial
        residual = trial_residual
        converged = largest <= 1e-12
    put(values)
    return converged, singular


# cbrt(eps) as C++'s std::cbrt gives it (2^-52 is a power of two, so its cube root is 2^(-52/3) correctly rounded).
_UPDATE_RING_CBRT_EPSILON = 6.0554544523933395e-06
_update_rings_said = set()


def update_ring_not_settled(ring, names, converged, singular):
    if converged or ring in _update_rings_said:
        return
    _update_rings_said.add(ring)
    print(f"warning: the ring of Updates {names} solved at once {'has a singular matrix' if singular else 'did not settle'}; its values are those of its last iterate.", file=sys.stderr)
`;
