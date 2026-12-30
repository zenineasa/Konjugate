/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The instant system as code export writes it (docs/proposals/algebraicConstraints.md, Code export, FMU export and SSP export): the
// algebraic states (balances, `kind: "algebraic"`) and found states (`kind: "found"`) of a model, the conditions that find the found states
// kept on them, and the Newton blocks the engine solves them in, worked out from the model code export builds (buildModel) exactly as
// engine/src/conditionPlan.cpp and engine/src/instantSystem.cpp work them out from the engine's plan: the same matching, the same blocks in
// the same order, each block's rows and unknowns in the same order, each row's parts summed in the same order and its matrix's entries
// (every part differentiated by every binding it uses, src/expressionDerivative.mjs) listed in the same order. The exported program solves
// each block with engine/include/konjugate/integrators/instantSolve.hpp (or its Python port), so it finds the values the engine finds.
// No DOM and no strings shown to people.

import { differentiateNode } from './expressionDerivative.mjs';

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

// Each condition kept on the found state its matching leads to (planConditions in engine/src/conditionPlan.cpp): the equations are every
// balance (an algebraic state that is not found), in state order, then every condition, in the order the model lists them (its nodes', then
// its relationships'); each balance's candidates its own state first, then the other unknowns it reads; a condition's the unknowns it reads.
// A condition matched to a balance's state is followed through the balance matched to it until a found state. Each is appended, as a part,
// to its home node's parts (`build` makes it, given the home node's plan and the found state's id). The structure was checked when the model
// was (the engine refuses what cannot be homed), so a model that reaches here homes every condition.
function homeConditions({ nodePlans, stateRecord, unknowns, foundIndexes, conditions, build }) {
    const unknownOf = new Map(unknowns.map((index, position) => [index, position]));
    const reach = (reads) => sortedUnique(reads.filter((index) => unknownOf.has(index)).map((index) => unknownOf.get(index)));
    const balanceReads = new Map();
    for (const plan of nodePlans) {
        for (const part of plan.residualParts ?? []) {
            const output = stateRecord.get(part.outputStateId).globalIndex;
            if (!balanceReads.has(output)) balanceReads.set(output, []);
            balanceReads.get(output).push(...partReads(part, stateRecord));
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
    conditions.forEach((condition, index) => {
        const used = new Set([...symbolsOfMathJson(condition.condition.left?.mathJson), ...symbolsOfMathJson(condition.condition.right?.mathJson)]);
        const reads = [];
        for (const binding of condition.condition.bindings ?? []) {
            if (binding.kind === 'parameter' || binding.kind === 'time' || !used.has(binding.symbol)) continue;
            const record = stateRecord.get(binding.stateId);
            if (record) reads.push(record.globalIndex);
        }
        equations.push({ condition: true, index, candidates: reach(reads) });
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
        plan.residualParts.push(build(conditions[equations[index].index], plan, record.state.id));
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
export function compileInstantSystem({ nodePlans, stateRecord, globalStateCount, unknownIds, foundIds, conditions, buildCondition, compileExpression }) {
    compileNode = compileExpression;
    const unknowns = sortedUnique([...unknownIds].map((stateId) => stateRecord.get(stateId)?.globalIndex).filter((index) => index !== undefined));
    if (!unknowns.length) return null;
    const foundIndexes = new Set([...foundIds].map((stateId) => stateRecord.get(stateId)?.globalIndex).filter((index) => index !== undefined));
    if (foundIndexes.size || conditions.length) homeConditions({ nodePlans, stateRecord, unknowns, foundIndexes, conditions, build: buildCondition });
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
            for (const index of partReads(part, stateRecord)) if (entryOfState[index] !== none) reads[output].push(entryOfState[index]);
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
    return { unknowns, blocks, nodeLocalBlocks, nodeIndexOfState };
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
    const indent = '    ';
    const branch = (blockIndex) => `${indent}    ${blockIndex === 0 ? 'if' : 'elif'} block == ${blockIndex}:`;
    const residualCases = blocks.flatMap((block, blockIndex) => [
        branch(blockIndex),
        ...block.unknowns.map((index, unknown) => `${indent}        values[${index}] = y[${unknown}]`),
        ...block.rowParts.flatMap((parts, row) => parts.flatMap((part, position) => [
            `${indent}        # ${part.entityLabel}`,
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
