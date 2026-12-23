/* Copyright © 2026 Zenin Easa Panthakkalakath */

// An FMU node and a component instance are both a part with inputs and outputs, drawn and connected alike
// (docs/proposals/rootPorts.md, stage 5): its inputs are terminals on its left edge, its outputs on its right, and a connection is
// made by dragging from one to the other. What the terminals are, and what a connection writes, is worked out here from what the
// file already holds, so nothing new is stored: an FMU's input reading a state is the binding Connect to… writes
// ({ key, kind: "state", nodeId, stateId }), and a value reaching a component's in port, or any Konjugate state, is a one-way
// relationship that sets it. No DOM, so `npm test` runs it.

import { t } from './i18n.mjs';
import { writeLatex } from './latexReader.mjs';
import { stateKinds } from './ratesAndUpdates.mjs';

const nodeName = (node) => node.title ?? node.name ?? '';
const stateName = (state) => state.label ?? state.name ?? state.symbol;
const endpointOf = (edge, role) => (edge[role] !== null && typeof edge[role] === 'object'
    ? { nodeId: edge[role].nodeId, stateId: edge[role].stateId ?? null }
    : { nodeId: edge[role], stateId: edge[`${role}StateId`] ?? null });

// An FMU node's terminals: its inputs (causality "input"; its parameters stay on its card), each with what it reads now, and its
// outputs, each with the state it sets. `ports` is the FMU's ports as describeInstalledFmuPorts gives them; `nodes` the model's
// nodes, to name what an input reads. `{ inputs: [{ key, name, unit, start, reads }], outputs: [{ key, name, unit, stateId }] }`,
// `reads` `{ nodeId, stateId, text }` for an input bound to a state, `{ value, text }` for one given a value, or null (the FMU's
// own start).
export function fmuBoxPorts(node, ports, nodes = []) {
    const implementation = node.implementation;
    if (implementation?.kind !== 'fmi' || !ports) return { inputs: [], outputs: [] };
    const bindings = new Map((implementation.bindings ?? []).map((binding) => [binding.key, binding]));
    const inputs = (ports.inputs ?? []).filter((port) => port.causality === 'input').map((port) => {
        const binding = bindings.get(port.key);
        let reads = null;
        if (binding?.kind === 'state' && binding.stateId != null) {
            // With no node, it reads one of the FMU node's own states (Connect to…'s "this."), as a drag of its output to its input does.
            const source = binding.nodeId == null ? node : nodes.find((candidate) => candidate.id === binding.nodeId && !candidate.deleted);
            const state = source?.states?.find((candidate) => candidate.id === binding.stateId);
            reads = { nodeId: binding.nodeId ?? node.id, stateId: binding.stateId, text: source && state ? `${source === node ? 'this' : nodeName(source)}.${state.symbol}` : t('boxPorts.stateGone') };
        } else if (binding?.kind === 'value') {
            reads = { value: Number(binding.value), text: String(binding.value) };
        }
        return { key: port.key, name: port.name ?? port.key, unit: port.unit ?? '', start: port.start, reads };
    });
    const outputPorts = new Map((ports.outputs ?? []).map((port) => [port.key, port]));
    const outputs = (implementation.outputs ?? []).map((output) => {
        const port = outputPorts.get(output.key);
        const state = (node.states ?? []).find((candidate) => candidate.id === output.stateId);
        return { key: output.key, name: port?.name ?? (state ? stateName(state) : output.key), unit: port?.unit ?? state?.unit ?? '', stateId: output.stateId };
    }).filter((output) => (node.states ?? []).some((state) => state.id === output.stateId));
    return { inputs, outputs };
}

// A component instance's terminals, from its declared ports (instancePorts in src/components.mjs, ids in the project's space): in
// ports on the left, out ports and ports both ways on the right. `{ inputs, outputs }`, each `{ key, name, unit, stateId, nodeId,
// connected }`.
export function instanceBoxPorts(ports) {
    const terminal = (port) => ({ key: port.key, name: port.name, unit: port.unit ?? '', stateId: port.stateId, nodeId: port.nodeId, connected: Boolean(port.connected) });
    const declared = ports.filter((port) => port.declared);
    return { inputs: declared.filter((port) => port.direction === 'in').map(terminal), outputs: declared.filter((port) => port.direction !== 'in').map(terminal) };
}

// What an input terminal says when nothing is connected to it, and when something is, with the timing a person needs: an FMU reads
// its inputs at the start of each step, so a value from an Update arrives a step late.
export function inputTerminalText(input, { kind, startText = null }) {
    if (kind === 'fmu') {
        if (!input.reads) return { detail: startText ? t('boxPorts.fmuStartAt', { start: startText }) : t('boxPorts.fmuStart'), tooltip: t('boxPorts.fmuReadsNothing', { input: input.name }) };
        return { detail: t('boxPorts.reads', { source: input.reads.text }), tooltip: t('boxPorts.readsTooltip', { input: input.name, source: input.reads.text }) };
    }
    return input.connected
        ? { detail: t('boxPorts.connected'), tooltip: t('boxPorts.connectedTooltip', { input: input.name }) }
        : { detail: startText ? t('ports.status.staysAt', { start: startText }) : t('boxPorts.nothingConnected'), tooltip: t('boxPorts.nothingConnectedTooltip', { input: input.name }) };
}

// A name for a part placed beside others of the same name (an FMU added twice, a component placed twice): its own when free, else
// numbered, "PidController 2", "PidController 3", so its card, its arrows and the messages about it say which one is meant.
export function distinctPartName(name, takenNames) {
    const taken = new Set(takenNames);
    if (!taken.has(name)) return name;
    for (let number = 2; ; number += 1) if (!taken.has(`${name} ${number}`)) return `${name} ${number}`;
}

// Where, along the model's x, a part placed beside the drawn model goes so that nothing drawn covers another: right of the right edge of
// every label and terminal drawn (`drawnRightPx`, on screen), with room for the new box's own input terminals and half its body, turned
// into model units at the current zoom (`pixelsPerUnit` at `atX`, which stands at `atScreenX`); never nearer than `minimumStep`. A fixed
// step alone put a second FMU's terminals over the first one's label at some zooms, where a drop meant for a covered row landed on a
// terminal (the bug hunt).
export const placementRoomPx = { inputTerminals: 230, boxHalfUnits: 0.75 };
export function placementBeside({ atX, atScreenX, pixelsPerUnit, drawnRightPx, minimumStep }) {
    const fixed = atX + minimumStep;
    if (!(pixelsPerUnit > 1) || !Number.isFinite(drawnRightPx) || !Number.isFinite(atScreenX)) return fixed;
    const clear = atX + (Math.max(drawnRightPx, atScreenX) - atScreenX + placementRoomPx.inputTerminals) / pixelsPerUnit + placementRoomPx.boxHalfUnits;
    return Math.max(fixed, clear);
}

// Why a drag from a terminal connects nothing where it was let go, said on the status line; '' when the drop can connect. `drag` is
// { box, role, terminal } (role "input" or "output"), `target` what is under the pointer: a terminal { kind: "terminal", box, role,
// terminal }, a node { kind: "node", node }, or null for empty canvas. A drop is never silently dropped (the bug hunt: a drag onto a
// row hidden under another box's terminal landed on that terminal and did nothing).
export function boxDropProblem(drag, target) {
    const dragged = { box: drag.box.name, terminal: drag.terminal.name, role: drag.role === 'input' ? 'input' : 'output' };
    if (!target) return t('boxPorts.dropNowhere', dragged);
    // As the card's Connect to… does not offer it: a program cannot read a switched-off node.
    if (target.kind === 'node' && target.node.enabled === false && drag.role === 'input') return t('boxPorts.dropOnSwitchedOff', { ...dragged, node: nodeName(target.node) });
    if (target.kind !== 'terminal' || target.role !== drag.role) return '';
    if (target.box.key === drag.box.key && String(target.terminal.key) === String(drag.terminal.key)) return t('boxPorts.dropWhereStarted', dragged);
    return t('boxPorts.dropOnSameRole', { ...dragged, targetBox: target.box.name, targetTerminal: target.terminal.name });
}

// Whether to ask the library again for an FMU's ports, to draw its box's terminals: never once they are known; once at first; and again
// a short while after a lookup failed, since it can fail only for now (a project's own FMU still being installed from its file as the
// project opens, the bug hunt's box without terminals until it was edited). `cached` is what the last lookup gave, `askedAt` when it was
// asked (null never, "pending" while it runs), `now` the time, in milliseconds.
export const fmuPortsRetryMs = 2000;
export function shouldAskFmuPorts(cached, askedAt, now) {
    if (cached && !cached.error) return false;
    if (askedAt === null || askedAt === undefined) return true;
    if (askedAt === 'pending') return false;
    return now - askedAt >= fmuPortsRetryMs;
}

// The binding Connect to… writes for an FMU input reading a state: the same entry, so a drag and the card are one thing.
// One of the FMU node's own states (`ownNodeId`) is written as Connect to… writes "this.": without a node.
export function fmuInputBinding(inputKey, source, ownNodeId = null) {
    return source.nodeId === ownNodeId && ownNodeId !== null
        ? { key: inputKey, kind: 'state', stateId: source.stateId }
        : { key: inputKey, kind: 'state', nodeId: source.nodeId, stateId: source.stateId };
}

// Whether a value can be set on a state by a relationship: an Update can (a relationship's single equation gives an Update its
// value); a Rate cannot, since a relationship adds a rate to it. `null` when it can, else why not, said for the status line.
export function settingRefusal(target, nodes, edges) {
    const node = nodes.find((candidate) => candidate.id === target.nodeId);
    const state = node?.states?.find((candidate) => candidate.id === target.stateId);
    if (!state) return t('boxPorts.stateNoLongerThere');
    if (stateKinds(nodes, edges).get(Number(state.id))?.kind !== 'update') return t('boxPorts.isRate', { state: `${nodeName(node)}.${state.symbol}` });
    const already = edges.find((edge) => !edge.deleted && (() => { const end = endpointOf(edge, 'target'); return end.nodeId === target.nodeId && end.stateId === target.stateId; })());
    if (already) return already.title ?? already.name
        ? t('boxPorts.alreadySet', { state: `${nodeName(node)}.${state.symbol}`, relationship: already.title ?? already.name })
        : t('boxPorts.alreadySetUnnamed', { state: `${nodeName(node)}.${state.symbol}` });
    return null;
}

const capitalised = (symbol) => `${symbol.charAt(0).toUpperCase()}${symbol.slice(1)}`;

// The one-way relationship that sets `target` (an Update) to the value of `source`, as a project document's edge: named
// "Target.state = Source.state", its equation the source's value (or `transform` applied to it: linear `{ factor, offset }` or
// `{ map: [[from, to], …] }`, docs/proposals/ssp.md, stage 2), written as the editor writes a relationship's equation (a binding
// named source<Symbol>).
export function settingRelationship({ id, source, target, nodes, transform = null }) {
    const sourceNode = nodes.find((node) => node.id === source.nodeId);
    const targetNode = nodes.find((node) => node.id === target.nodeId);
    const sourceState = sourceNode.states.find((state) => state.id === source.stateId);
    const targetState = targetNode.states.find((state) => state.id === target.stateId);
    const symbol = `source${capitalised(sourceState.symbol)}`;
    let mathJson = symbol;
    if (transform?.map?.length) {
        // Round to nearest integer before comparing (matching TransformedFmuProvider's std::floor(raw + 0.5)).
        // The equation language requires a final \text{otherwise} branch and has no custom-message fail operation;
        // 0 / 0 produces NaN so the engine fails the run ("A node's own part produced a value that is not a finite number.").
        const rounded = ['Floor', ['Add', symbol, 0.5]];
        mathJson = ['Which', ...transform.map.flatMap(([from, to]) => [['Equal', rounded, from], to]), 'True', ['Divide', 0, 0]];
    } else if (transform && (transform.factor !== undefined || transform.offset !== undefined)) {
        const factor = transform.factor ?? 1;
        const offset = transform.offset ?? 0;
        const scaled = factor === 1 ? symbol : ['Multiply', factor, symbol];
        mathJson = offset === 0 ? scaled : ['Add', scaled, offset];
    }
    const latex = writeLatex(mathJson);
    return {
        id, name: `${nodeName(targetNode)}.${targetState.symbol} = ${nodeName(sourceNode)}.${sourceState.symbol}`,
        source: { nodeId: source.nodeId, stateId: source.stateId }, target: { nodeId: target.nodeId, stateId: target.stateId },
        directionality: 'directed', equation: latex,
        equationModel: { latex, output: { role: 'target', stateId: target.stateId }, bindings: [{ kind: 'state', role: 'source', nodeId: source.nodeId, stateId: source.stateId, symbol }], mathJson },
        parameters: []
    };
}

// Where a read's line ends on its FMU input's terminal, on screen: at the middle of the terminal's edge that faces its source (`sourceX`,
// the source's x on screen) -- its left edge for a source to its left, its right edge, against the box, for one to its right or straight
// above or below. Ending every line at the right edge sent a line from the left behind the other inputs' labels first, so its arrow
// seemed to feed another input. `rect` is the terminal's on-screen box ({ left, right, top, height }); returns { x, y }.
export function inputTerminalLineEnd(rect, sourceX) {
    return { x: sourceX < (rect.left + rect.right) / 2 ? rect.left : rect.right, y: rect.top + rect.height / 2 };
}

// Where a read's line starts on the FMU output terminal of the state it reads, on screen: its mirror, at the middle of the terminal's
// edge that faces the reading node (`targetX`, its x on screen) -- its right edge for a reader to its right, its left edge, against the
// box, for one to its left or straight above or below. The line started at the middle of the box, so a read of an FMU's output seemed
// to come from the box rather than from the output drawn beside it. `rect` is the terminal's on-screen box; returns { x, y }.
export function outputTerminalLineStart(rect, targetX) {
    return { x: targetX > (rect.left + rect.right) / 2 ? rect.right : rect.left, y: rect.top + rect.height / 2 };
}

// A read's arrowhead, at the end of its line into an FMU input: its tip on the end (the terminal), pointing along the line, so which
// input a line feeds is read off its arrow. A cone `length` long, centred half its length back from the end. `start` and `end` are
// points ({ x, y, z }); returns { position, direction } (a unit vector), or null for a line of no length.
export function inputArrowhead(start, end, length) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const distance = Math.hypot(dx, dy, dz);
    if (!distance) return null;
    const direction = { x: dx / distance, y: dy / distance, z: dz / distance };
    return { position: { x: end.x - direction.x * (length / 2), y: end.y - direction.y * (length / 2), z: end.z - direction.z * (length / 2) }, direction };
}

// The order an FMU's input terminals are shown in, top to bottom: the inputs that read a source on screen sorted by how high their sources
// stand (`sourceY`, a Map of input key to its source's y on screen, y down; missing or not finite for an input reading nothing or nothing
// shown), so their lines do not cross; inputs reading nothing keep their places. Starting from the order `shown` before (or the FMU's own,
// `keys`), two neighbours trade places only when their sources are more than `tolerance` pixels apart, so a node dragged level with
// another does not make the terminals swap back and forth. Display only: `keys` (the FMU's own order) is never changed.
export function inputTerminalOrder(keys, sourceY, shown = null, tolerance = 6) {
    const start = shown && shown.length === keys.length && keys.every((key) => shown.includes(key)) ? [...shown] : [...keys];
    const placed = (key) => Number.isFinite(sourceY.get(key));
    // Inputs reading nothing stand where the FMU puts them; those reading something fill the other places.
    const order = keys.map((key) => (placed(key) ? null : key));
    const connected = start.filter(placed);
    for (let pass = 0; pass < connected.length; pass += 1) {
        let swapped = false;
        for (let index = 0; index + 1 < connected.length; index += 1) {
            if (sourceY.get(connected[index]) - sourceY.get(connected[index + 1]) > tolerance) {
                [connected[index], connected[index + 1]] = [connected[index + 1], connected[index]];
                swapped = true;
            }
        }
        if (!swapped) break;
    }
    let next = 0;
    return order.map((key) => key ?? connected[next++]);
}
