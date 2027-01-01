/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Why a run stopped, in words a person can act on: the engine's message (which reaches the renderer as one line, often
// prefixed by a code) turned into a title, a few lines and the nodes it is about. For an imported FMU the engine names
// the FMU's model, its call, the time and what the FMU said (engine/include/konjugate/fmiImportedNode.hpp, refused());
// this finds the node or nodes running that FMU, says the call in plain words, and gives the value the offending
// variable started from, or every parameter's when the FMU refused a step, since a parameter left at 0 is the usual
// cause. See docs/proposals/fmuImportWorkflow.md, stage 1.

import { catalogMessage } from './engineMessages.mjs';
import { formatList, joinList, t } from './i18n.mjs';
import { modelRelationships } from './modelRelationships.mjs';

const fmuRefusal = /^The FMU '(.+?)' (refused|failed fatally in) (\S+)(?: \(([^)]*)\))?(?: at t = (\S+?))?: (.*)$/s;

// What an FMU refused: { modelName, fatal, call, what, time, reason }, from the engine's code and values (fmuRefused,
// engine/src/runFailureCodes.cpp), or, from an engine before them, read from its sentence. Null when it is not an FMU's refusal.
function fmuRefusalOf(text, runFailure) {
    if (runFailure?.code === 'fmuRefused') {
        const value = (name) => (runFailure.arguments ?? []).find((argument) => argument.name === name);
        const doing = value('doing')?.text;
        const what = doing === 'setting' || doing === 'getting' ? `${doing} '${value('variable')?.text ?? ''}'`
            : doing === 'step' ? `a step of ${numberText(value('step')?.number)}`
            : doing === 'other' ? value('what')?.text : undefined;
        return {
            modelName: value('model')?.text ?? '', fatal: value('fatal')?.text === 'true', call: value('call')?.text ?? '', what,
            time: value('timed')?.text === 'true' ? numberText(value('time')?.number) : undefined,
            reason: value('said')?.text === 'true' ? value('reason')?.text ?? '' : ''
        };
    }
    const refusal = fmuRefusal.exec(text);
    if (!refusal) return null;
    const [, modelName, how, call, what, time, reason] = refusal;
    return { modelName, fatal: how !== 'refused', call, what, time, reason };
}

// The ids of the nodes a run failure's values name, as the document has them: a node named, or the node of a state named (the states a
// constraint's start or projection could not meet, docs/proposals/algebraicConstraints.md).
function namedNodeIds(runFailure, nodes) {
    const named = (runFailure?.arguments ?? []).filter((argument) => argument.entityKind === 'node').map((argument) => String(argument.entityId));
    const states = new Set((runFailure?.arguments ?? []).filter((argument) => argument.entityKind === 'state').map((argument) => String(argument.entityId)));
    return nodes.filter((node) => named.includes(String(node.id)) || (node.states ?? []).some((state) => states.has(String(state.id)))).map((node) => node.id);
}

// What an FMI call was for, as a person would say it; what names the variable or step, from the engine's message.
function plainCall(call, what) {
    const variable = /^(setting|getting) '(.+)'$/.exec(what ?? '');
    if (variable) return t(variable[1] === 'setting' ? 'runFailure.call.setting' : 'runFailure.call.getting', { name: variable[2] });
    if (/DoStep$/.test(call)) {
        const step = /^a step of (.+)$/.exec(what ?? '');
        return step ? t('runFailure.call.stepOf', { step: step[1] }) : t('runFailure.call.step');
    }
    if (/Instantiate/.test(call)) return t('runFailure.call.start');
    if (/InitializationMode$|SetupExperiment$/.test(call)) return t('runFailure.call.startValues');
    if (/FMUstate|FMUState/i.test(call)) return t('runFailure.call.state');
    return what ? `${call} (${what})` : call;
}

// The FMU's own reason, without the log category some FMUs put first ("logStatusError: ...").
function plainReason(reason) {
    const text = String(reason ?? '').trim().replace(/^log[A-Za-z]*:\s*/, '');
    if (!text || /^it gave no reason\.?$/.test(text)) return '';
    return text.endsWith('.') ? text : `${text}.`;
}

function numberText(value) {
    return Number.isFinite(value) ? String(Number(value.toPrecision(12))) : String(value);
}

function nodeName(node) {
    return node?.name ?? node?.title ?? `node ${node?.id}`;
}

// What a binding of `node`'s program reads and the value it starts from: { label, value, unit } or null.
function bindingStart(binding, node, nodes, sharedParameters, port = null) {
    // Left to the FMU, or given a value in the file (docs/proposals/fmuImportWorkflow.md, stage 2).
    if (binding?.kind === 'value') return { label: t('runFailure.start.inFile'), value: Number(binding.value), unit: '' };
    const ownStart = () => (Number.isFinite(port?.start) ? { label: t('runFailure.start.own'), value: port.start, unit: '', own: true } : null);
    if (!binding) return ownStart();
    if (binding.kind === 'parameter') {
        const shared = sharedParameters.find((candidate) => candidate.id === binding.sharedParameterId);
        if (!shared) return ownStart();
        return { label: t('runFailure.start.shared', { name: shared.name ?? shared.symbol }), value: shared.schedule ? null : Number(shared.value ?? 0), unit: shared.unit ?? '', scheduled: Boolean(shared.schedule) };
    }
    if (binding.kind === 'state') {
        const owner = binding.nodeId === undefined || binding.nodeId === null ? node : nodes.find((candidate) => candidate.id === binding.nodeId);
        const state = owner?.states?.find((candidate) => candidate.id === binding.stateId);
        if (!state) return ownStart();
        return {
            label: owner === node ? `this.${state.symbol}` : `${nodeName(owner)}.${state.symbol}`,
            value: Number(state.initialValue ?? state.value ?? 0), unit: state.unit ?? ''
        };
    }
    return null;
}

function valueText(start) {
    if (!start) return t('runFailure.value.notSet');
    if (start.own) return t('runFailure.value.own', { value: numberText(start.value) });
    if (start.scheduled) return t('runFailure.value.scheduled', { label: start.label });
    return `${numberText(start.value)}${start.unit ? ` ${start.unit}` : ''}`;
}

const listOf = formatList;

const maximumListed = 8;

// message: the engine's text. document: { nodes, edges, sharedParameters } as the project serializes them. fmuPorts: an
// object from node id to that node's FMU ports (src/fmuDescription.mjs describeInstalledFmuPorts), for the FMU nodes
// whose ports could be read. runFailure: the engine's { code, message, arguments } for it, when the run gave one (an engine
// before them, or a run without an event stream, gives none, and its sentence is read instead). Returns { title, lines,
// nodeIds, message } -- message the engine's text without its code.
export function describeRunFailure(message, document = {}, fmuPorts = {}, runFailure = null) {
    const nodes = document.nodes ?? [];
    const edges = document.edges ?? [];
    const sharedParameters = document.sharedParameters ?? [];
    let text = String((message || runFailure?.message) ?? '').trim();
    for (let previous = ''; previous !== text;) {
        previous = text;
        text = text.replace(/^[A-Z][A-Z0-9_]+:\s*/, '').replace(/^Error:\s*/, '').replace(/^A node program failed:\s*/, '');
    }
    if (!text) return { title: t('runFailure.noReason'), lines: [], nodeIds: [], message: text };

    const refusal = fmuRefusalOf(text, runFailure);
    if (refusal) {
        const { modelName, fatal, call, what, time, reason } = refusal;
        const fmuNodes = nodes.filter((node) => node.implementation?.kind === 'fmi');
        // The node the engine names, else the nodes running an FMU of that model.
        const named = namedNodeIds(runFailure, fmuNodes);
        let running = fmuNodes.filter((node) => named.includes(node.id));
        if (!running.length) running = fmuNodes.filter((node) => fmuPorts[node.id]?.name === modelName);
        if (!running.length && fmuNodes.length === 1) running = fmuNodes;
        const where = running.length ? t('runFailure.where.nodes', { nodes: listOf(running.map((node) => t('runFailure.quoted', { name: nodeName(node) }))) }) : t('runFailure.where.model', { model: modelName });
        const title = t(`runFailure.title.${fatal ? 'fatal' : 'refused'}${time === undefined ? '' : 'At'}`, { time: time ?? '', where, call: plainCall(call, what) });
        const lines = [];
        const said = plainReason(reason);
        if (said) lines.push(t('runFailure.itSaid', { said }));
        const node = running.length === 1 ? running[0] : null;
        const ports = node ? fmuPorts[node.id] : null;
        const bindings = node?.implementation?.bindings ?? [];
        const variable = /^setting '(.+)'$/.exec(what ?? '')?.[1];
        if (node && ports && variable) {
            const port = (ports.inputs ?? []).find((candidate) => candidate.name === variable);
            if (port) {
                const start = bindingStart(bindings.find((binding) => binding.key === port.key), node, nodes, sharedParameters, port);
                lines.push(t(start && !start.own ? 'runFailure.startedReading' : 'runFailure.started', { variable, value: valueText(start), label: start?.label ?? '' }));
            }
        } else if (node && ports) {
            // Refused at its start with inputs the project sets: their values first, as the likeliest reason. Some FMUs cannot
            // initialize from every input value (FMI 2.0.4 §4.2.4 has inputs set before initialization), and the inputs start at
            // the start values of what they read.
            if (/InitializationMode$|SetupExperiment$/.test(call)) {
                const given = (ports.inputs ?? []).filter((port) => port.causality !== 'parameter').map((port) => ({ port, start: bindingStart(bindings.find((binding) => binding.key === port.key), node, nodes, sharedParameters, port) }))
                    .filter(({ start }) => start && !start.own);
                if (given.length) {
                    const values = given.slice(0, maximumListed).map(({ port, start }) => t('runFailure.inputReads', { name: port.name, value: valueText(start), label: start.label }));
                    lines.unshift(t(given.length > maximumListed ? 'runFailure.startInputsMore' : 'runFailure.startInputs', { values: joinList(values), more: String(given.length - maximumListed) }));
                }
            }
            const parameters = (ports.inputs ?? []).filter((port) => port.causality === 'parameter');
            if (parameters.length) {
                const values = parameters.slice(0, maximumListed).map((port) => `${port.name} = ${valueText(bindingStart(bindings.find((binding) => binding.key === port.key), node, nodes, sharedParameters, port))}`);
                lines.push(parameters.length > maximumListed ? t('runFailure.parametersMore', { values: joinList(values), more: String(parameters.length - maximumListed) }) : t('runFailure.parameters', { values: joinList(values) }));
                const zeros = parameters.filter((port) => bindingStart(bindings.find((binding) => binding.key === port.key), node, nodes, sharedParameters, port)?.value === 0);
                if (zeros.length) lines.push(t('runFailure.zeroParameters', { names: listOf(zeros.map((port) => port.name)) }));
            }
        }
        return { title, lines, nodeIds: running.map((node) => node.id), message: text };
    }

    // Not an FMU: the engine's sentence from its code and values, in the person's language, naming what it is about.
    const said = runFailure ? catalogMessage('failure', runFailure.code, runFailure.arguments, document) : null;
    if (said) {
        const lines = /NonFinite$/.test(runFailure.code) ? [t('runFailure.nonFinite')] : [];
        return { title: t('runFailure.engineSaid', { said: /[.:!?]$/.test(said.trim()) ? said : `${said}.` }), lines, nodeIds: namedNodeIds(runFailure, nodes), message: text };
    }

    // From an engine before codes: its sentence, with a relationship named by its name rather than its number.
    const relationship = /^The relationship (\d+) /.exec(text);
    // A relationship array's member too, named as the array names it.
    const edge = relationship ? edges.find((candidate) => String(candidate.id) === relationship[1])
        ?? ((document?.relationshipArrays ?? []).length ? modelRelationships(document).memberEdge(Number(relationship[1])) : null) : null;
    const sentence = edge ? text.replace(/^The relationship \d+ /, `The relationship '${edge.name ?? edge.id}' `) : text;
    const lines = [];
    if (/non-finite/.test(text)) lines.push(t('runFailure.nonFinite'));
    return { title: t('runFailure.engineSaid', { said: sentence.endsWith('.') ? sentence : `${sentence}.` }), lines, nodeIds: [], message: text };
}
