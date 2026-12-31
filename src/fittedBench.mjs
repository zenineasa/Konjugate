/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A test bench for a part written as a program (docs/proposals/fittedParts.md, recommendation 4): a model of the part alone, every input
// it reads bound to a value for one run, run by the engine as any model is. One way for every kind of part: a node program of either
// format and an imported FMU through `value` bindings; a node's own part and a relationship through constant parameters of their own (an
// own part refuses `value` bindings). A result does not record what a program adds to a Rate state, so each fitted output is sent to an
// Update state of its own, in the output port's unit, which then holds the output's value itself; the sample is read at the run's last
// instant. A part that remembers (memory, a clock, an older program's members, an FMU) is run until its outputs settle.
//
// A part is named by `{ kind: 'node', nodeId }` (a node's program), `{ kind: 'ownPart', nodeId, termId }` or `{ kind: 'relationship',
// edgeId }`.

const appearance = { type: 'primitive', shape: 'box', color: '#2f6970' };

const same = (left, right) => String(left) === String(right);

// The part's node, own part or relationship in `document`, and its implementation.
export function findPart(document, part) {
    if (part?.kind === 'relationship') {
        const edge = (document?.edges ?? []).find((candidate) => same(candidate.id, part.edgeId));
        return edge?.implementation ? { owner: edge, implementation: edge.implementation } : null;
    }
    const node = (document?.nodes ?? []).find((candidate) => same(candidate.id, part?.nodeId));
    if (!node) return null;
    if (part.kind === 'ownPart') {
        const term = (node.sourceTerms ?? []).find((candidate) => same(candidate.id, part.termId));
        return term?.implementation ? { node, owner: term, implementation: term.implementation } : null;
    }
    return node.implementation ? { node, owner: node, implementation: node.implementation } : null;
}

// The part's input ports (its bindings' keys) and outputs ({ key, stateId, role }).
export function partPorts(implementation) {
    const inputs = (implementation?.bindings ?? []).map((binding) => binding.key);
    const outputs = Array.isArray(implementation?.outputs) && implementation.outputs.length
        ? implementation.outputs.map((output) => ({ key: output.key, stateId: output.stateId, role: output.role }))
        : implementation?.output ? [{ key: implementation.output.key, stateId: implementation.output.stateId, role: implementation.output.role }] : [];
    return { inputs, outputs };
}

// Whether a part keeps something between steps, so a run must step it until its outputs settle: an FMU, a program in the older format
// (which may keep members of its own) unless its description says it remembers nothing (`remembers: false`, as describeNodeProgram
// gives it), or a program whose description (describeProgram) declares memory or a clock.
export function partNeedsSettling(implementation, description = null) {
    if (implementation?.kind === 'fmi') return true;
    if ((implementation?.providerApiVersion ?? 2) === 1) return description?.remembers !== false;
    return Boolean((description?.memory ?? []).length || description?.clock);
}

// The bench for one run: `values` gives every input port its value, in the port's unit; `outputs` the output ports to fit (all, unsaid);
// `outputUnits` and `inputUnits` each port's unit ({ key: unit }), so a value goes in and comes out as the port has it. Returns
// { document, outputs: [{ key, stateId }] }: the states whose last value is each output's.
export function benchDocument(document, part, values, { outputs: fittedOutputs, outputUnits = {}, inputUnits = {} } = {}) {
    const found = findPart(document, part);
    if (!found) throw new Error('The part to test is not in the model.'); // i18n-ignore: for the code calling it
    const implementation = structuredClone(found.implementation);
    delete implementation.fitted;
    const ports = partPorts(found.implementation);
    for (const key of ports.inputs) {
        if (!Number.isFinite(values?.[key])) throw new Error(`The bench has no value for input ${key}.`); // i18n-ignore: for the code calling it
    }
    const wanted = new Set(fittedOutputs ?? ports.outputs.map((output) => output.key));
    let nextId = 1;
    const id = () => nextId++;
    const outputs = [];
    // An Update state of its own for each fitted output, in the output port's unit.
    const outputState = (key) => {
        const stateId = id();
        outputs.push({ key, stateId });
        return { id: stateId, name: key, symbol: `out${key.charAt(0).toUpperCase()}${key.slice(1)}`, initialValue: 0, unit: outputUnits[key] ?? '', kind: 'update' };
    };
    // A part's constant parameter for each input, for an own part or a relationship.
    const constants = () => ports.inputs.map((key) => ({ id: id(), name: key, symbol: key, value: values[key], unit: inputUnits[key] ?? '', mode: 'constant' }));
    // What the model requires, but the fitted version: the bench runs the live part.
    const requires = (document.requires ?? []).filter((entry) => entry !== 'fittedParts');
    const project = (nodes, edges = []) => ({
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, ...(requires.length ? { requires } : {}),
        ...(document.sharedParameters ? { sharedParameters: document.sharedParameters } : {}), nodes, edges
    });
    if (part.kind === 'node') {
        const node = { ...structuredClone(found.node), id: id(), position: [0, 0, 0], appearance, sourceTerms: [] };
        delete node.implementation;
        // Every input a value of its own; each output to its own Update state, or, not fitted, to a state of its own that is read by nothing.
        implementation.bindings = (implementation.bindings ?? []).map((binding) => ({ key: binding.key, kind: 'value', value: values[binding.key] }));
        const states = [];
        implementation.outputs = (implementation.outputs ?? []).map((output) => {
            const state = outputState(wanted.has(output.key) ? output.key : `unused${output.key.charAt(0).toUpperCase()}${output.key.slice(1)}`);
            if (!wanted.has(output.key)) outputs.pop();
            states.push(state);
            // A program in the older format, and an FMU, set a value only where the output says so; one in the current format sets an
            // Update state's value whatever it says.
            const setsValue = output.setsValue || implementation.kind === 'fmi' || (implementation.providerApiVersion ?? 2) === 1;
            return { ...output, stateId: state.id, ...(setsValue ? { setsValue: true } : {}) };
        });
        node.states = states;
        node.implementation = implementation;
        return { document: project([node]), outputs };
    }
    if (part.kind === 'ownPart') {
        const term = structuredClone(found.owner);
        const parameters = constants();
        term.id = id();
        term.parameters = parameters;
        implementation.bindings = parameters.map((parameter) => ({ key: parameter.name, kind: 'parameter', parameterId: parameter.id }));
        const state = outputState(implementation.output.key);
        implementation.output = { ...implementation.output, stateId: state.id };
        term.implementation = implementation;
        term.state = state.symbol;
        term.setsValue = true;
        const node = { id: id(), name: found.node.name, position: [0, 0, 0], appearance, states: [state], sourceTerms: [term] };
        return { document: project([node]), outputs };
    }
    // A relationship between two nodes of its own, its outputs to Update states at its ends.
    const edge = structuredClone(found.owner);
    const parameters = constants();
    const source = { id: id(), name: 'Source', position: [0, 0, 0], appearance, states: [], sourceTerms: [] };
    const target = { id: id(), name: 'Target', position: [1, 0, 0], appearance, states: [], sourceTerms: [] };
    const endState = (node) => {
        const state = { id: id(), name: 'End', symbol: 'end', initialValue: 0, unit: '', kind: 'rate' };
        node.states.push(state);
        return state;
    };
    const sourceEnd = endState(source);
    const targetEnd = endState(target);
    const sendTo = (output) => {
        const node = output.role === 'source' ? source : target;
        const state = outputState(output.key);
        node.states.push(state);
        return { ...output, stateId: state.id };
    };
    implementation.bindings = parameters.map((parameter) => ({ key: parameter.name, kind: 'parameter', parameterId: parameter.id }));
    if (Array.isArray(implementation.outputs) && implementation.outputs.length) implementation.outputs = implementation.outputs.filter((output) => wanted.has(output.key)).map(sendTo);
    else implementation.output = sendTo({ role: 'target', ...implementation.output });
    edge.id = id();
    edge.parameters = parameters;
    edge.source = { nodeId: source.id, stateId: sourceEnd.id };
    edge.target = { nodeId: target.id, stateId: targetEnd.id };
    edge.implementation = implementation;
    delete edge.equationModel;
    return { document: project([source, target], [edge]), outputs };
}

// The run configuration of a bench: one step for a part that keeps nothing; for one that remembers, `settle.duration` seconds, its
// samples every step so the last `settle.window` seconds can be looked at.
export function benchConfiguration({ timeStep = 1, settle = null } = {}) {
    const targetTime = settle?.duration > 0 ? settle.duration : timeStep;
    return { name: 'Test bench', targetTime, globalTimeStep: timeStep, outputInterval: timeStep, execution: { backend: 'serial' } };
}

// A run's sample. Without `settle`, each output's value at the run's last instant, settled. With it, each output's average over the last
// `settle.window` seconds, and whether it had settled: the averages over that window's first and second halves differ by at most
// `settle.tolerance` times the larger of 1 and its size. An output that flickers about a steady value, as a turbulent room's temperatures
// do, settles on average where its value at an instant never stops moving; an output still drifting does not. With a window holding one
// instant, its value there, settled.
export function benchSample(result, outputs, settle = null) {
    const samples = result?.samples ?? [];
    if (!samples.length) throw new Error('The bench run gave no samples.'); // i18n-ignore: for the code calling it
    const last = samples[samples.length - 1];
    const valueAt = (sample, stateId) => sample.states.find((state) => same(state.stateId, stateId))?.value;
    if (!settle) return { outputs: Object.fromEntries(outputs.map((output) => [output.key, valueAt(last, output.stateId)])), settled: true };
    const from = last.time - (settle.window ?? 0);
    const tail = samples.filter((sample) => sample.time >= from - 1e-12);
    const tolerance = settle.tolerance ?? 1e-6;
    const average = (series) => series.reduce((sum, value) => sum + value, 0) / series.length;
    const values = {};
    let settled = true;
    for (const output of outputs) {
        const series = tail.map((sample) => valueAt(sample, output.stateId));
        values[output.key] = average(series);
        if (series.some((value) => !Number.isFinite(value))) {
            settled = false;
            continue;
        }
        if (series.length < 2) continue;
        const half = Math.floor(series.length / 2);
        const change = Math.abs(average(series.slice(series.length - half)) - average(series.slice(0, half)));
        if (change > tolerance * Math.max(1, Math.abs(values[output.key]))) settled = false;
    }
    return { outputs: values, settled };
}
