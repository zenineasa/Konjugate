/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Root ports on the canvas (docs/proposals/rootPorts.md, stage 2): what a project's top-level port terminal says, where it
// stands, and the node Add › Input port and Add › Output port make for one. No DOM and no three.js, so `npm test` runs it;
// the canvas turns the positions into terminals drawn as a subsystem's inside view draws its own. Its words are the app's
// (src/i18n.mjs).

import { formatList, joinList, t } from './i18n.mjs';

// The mark a terminal carries, as a subsystem's terminals do.
export function portBadge(direction) {
    return direction === 'in' ? t('ports.badge.in') : direction === 'out' ? t('ports.badge.out') : t('ports.badge.both');
}

// In ports stand on the left of what is shown, out ports and ports both ways on the right.
export function portSide(direction) {
    return direction === 'in' ? 'left' : 'right';
}

// How a direction is said in a list: "In", "Out", "In and out".
export function portDirectionLabel(direction) {
    return direction === 'in' ? t('ports.direction.in') : direction === 'out' ? t('ports.direction.out') : t('ports.direction.both');
}

// Whether a port takes a value from outside: an in port, or one both ways.
export const takesFromOutside = (port) => port.direction !== 'out';

// What a port does when the project runs on its own: an in port nothing in the project reaches holds its start value,
// said plainly ("nothing connected · stays at 20 °C"); '' when something reaches it or it only offers a value outside.
// With a test signal (stage 6), what it does when run here instead ("nothing connected · run here, set to 21 °C").
export function rootPortStatus(port, startText, signalText = null) {
    if (!takesFromOutside(port) || port.reached) return '';
    return signalText ? t('ports.status.runHere', { signal: signalText }) : t('ports.status.staysAt', { start: startText });
}

// What a port's test signal does, in a few words: "set to 21 °C", "follows its schedule" (docs/proposals/rootPorts.md, stage 6).
export function rootPortSignalText(signal, valueText) {
    if (signal?.kind === 'constant') return t('ports.signal.setTo', { value: valueText(signal.value) });
    if (signal?.kind === 'schedule') return t('ports.signal.followsSchedule', { count: signal.samples.length });
    return null;
}

// The same said of the port in a sentence: "sets it to 21 °C", "follows its schedule (3 samples)".
export function rootPortSignalSentence(signal, valueText) {
    if (signal?.kind === 'constant') return t('ports.signal.setsItTo', { value: valueText(signal.value) });
    if (signal?.kind === 'schedule') return t('ports.signal.followsSchedule', { count: signal.samples.length });
    return null;
}

// A terminal's text: `{ badge, name, detail, summary, tooltip }`. `startText` is the port's start value written with its unit;
// `signalText` and `signalSentence` its test signal's words (rootPortSignalText, rootPortSignalSentence), when it has one.
export function rootPortTerminalText(port, { startText, signalText = null, signalSentence = signalText }) {
    const status = rootPortStatus(port, startText, signalText);
    const unit = port.unit ? port.unit : '';
    const detail = status || [port.symbol, unit].filter(Boolean).join(' · ');
    const offering = { direction: port.direction === 'in' || port.direction === 'out' ? port.direction : 'both', name: port.name, symbol: port.symbol };
    const sentences = [unit ? t('ports.tooltip.offeringWithUnit', { ...offering, unit }) : t('ports.tooltip.offering', offering)];
    if (status) sentences.push(signalText ? t('ports.tooltip.whenSignal', { signal: signalSentence }) : t('ports.tooltip.whenStays', { start: startText }));
    return {
        badge: portBadge(port.direction),
        name: port.name,
        detail,
        // The tooltip without its last sentence (what clicking does), for the status line when it is clicked.
        summary: sentences.join(' '),
        tooltip: [...sentences, t('ports.tooltip.click')].join(' ')
    };
}

// Where each terminal stands: `Map(key → { position: [x, y, z], side })`. In ports to the left of `bounds`, the others to
// its right, `gap` beyond it, each side stacked along `stackAxis` (1 for y, 2 for z) by the height of its port's node, so
// few dotted lines cross, `spacing` apart and centred on the middle. A position the person has dragged a terminal to
// (`saved`, the block's `terminalPositions`) is kept.
export function layoutRootPortTerminals(ports, { bounds, stackAxis = 1, stackSign = 1, nodeHeight = () => null, saved = [], spacing = 1.35, gap = 4 }) {
    const centre = bounds.centre;
    const sides = { left: [], right: [] };
    ports.forEach((port) => sides[portSide(port.direction)].push(port));
    const positions = new Map();
    Object.entries(sides).forEach(([side, items]) => {
        const height = (port) => nodeHeight(port.nodeId) ?? centre[stackAxis];
        const ordered = [...items].sort((a, b) => stackSign * (height(b) - height(a)) || a.key - b.key);
        ordered.forEach((port, index) => {
            const position = [...centre];
            position[0] = side === 'left' ? bounds.min[0] - gap : bounds.max[0] + gap;
            position[stackAxis] = centre[stackAxis] + stackSign * ((ordered.length - 1) / 2 - index) * spacing;
            positions.set(port.key, { position, side });
        });
    });
    (saved ?? []).forEach((entry) => {
        const placed = positions.get(entry.portKey);
        if (placed && Array.isArray(entry.position) && entry.position.length === 3 && entry.position.every(Number.isFinite)) placed.position = [...entry.position];
    });
    return positions;
}

// A terminal moved to `position` (or put back to the automatic layout, `null`), in a block's `terminalPositions`; the
// field is left out when nothing is placed. Returns the new list or undefined.
export function placedTerminalPositions(entries, portKey, position) {
    const others = (entries ?? []).filter((entry) => entry.portKey !== portKey);
    const next = position ? [...others, { portKey, position: [...position] }] : others;
    return next.length ? next : undefined;
}

// The symbol of the state Add › Input port makes from the port's name, in lower camel case as every symbol is ("Room
// temperature" → roomTemperature, "2nd input" → u2ndInput); 'u' for an input and 'y' for an output when nothing usable is left.
export function portSymbolFromName(name, direction = 'in') {
    const words = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const fallback = direction === 'out' ? 'y' : 'u';
    if (!words.length) return fallback;
    const joined = words.map((word, index) => (index ? word[0].toUpperCase() + word.slice(1) : word)).join('');
    return /^[a-z]/.test(joined) ? joined : `${fallback}${joined[0].toUpperCase()}${joined.slice(1)}`;
}

// The node Add › Input port or Output port makes, as a project document's node: one Update state of the port's name and
// unit starting at 0, at `position`. `ids` gives the node's and the state's ids.
export function portNodeDocument({ name, unit = '', direction, position, ids, saysKinds = true }) {
    const title = String(name ?? '').trim() || (direction === 'out' ? t('ports.defaultName.out') : t('ports.defaultName.in'));
    return {
        id: ids.nodeId, name: title, position: [...position], rotation: [0, 0, 0], scale: [1, 1, 1],
        states: [{ id: ids.stateId, name: title, symbol: portSymbolFromName(title, direction), initialValue: 0, unit: String(unit ?? '').trim(), ...(saysKinds ? { kind: 'update' } : {}) }],
        sourceTerms: [], appearance: { type: 'primitive', shape: 'sphere', color: direction === 'out' ? '#7a5a34' : '#34727a' }
    };
}

// How many in and out ports a project offers, said for a summary ("2 in, 1 out"; "1 in and out"); '' for none.
export function portCountText(ports) {
    const count = (direction) => ports.filter((port) => (port.direction ?? 'both') === direction).length;
    return joinList([['in', count('in')], ['out', count('out')], ['both', count('both')]]
        .filter(([, number]) => number > 0).map(([direction, number]) => t(`ports.count.${direction}`, { count: number })));
}

// The component bar's interface line (docs/proposals/rootPorts.md, Opening a component file): "PID controller is a component:
// 2 in ports, 1 out port, 3 exposed parameters."
export function componentInterfaceLine(name, ports, exposedParameters = 0) {
    const count = (direction) => ports.filter((port) => (port.direction ?? 'both') === direction).length;
    const parts = [
        count('in') ? t('ports.interface.in', { count: count('in') }) : null,
        count('out') ? t('ports.interface.out', { count: count('out') }) : null,
        count('both') ? t('ports.interface.both', { count: count('both') }) : null,
        exposedParameters ? t('ports.interface.parameters', { count: exposedParameters }) : null
    ].filter(Boolean);
    return parts.length ? t('ports.interface.line', { name, parts: joinList(parts) }) : t('ports.interface.none', { name });
}

// What saving a component file changes for the models that link it, from interfaceChanges' conflicts (ports and parameters
// removed or changed) and the open projects known to link the file, by name: '' when nothing would be asked.
export function linkedChangeWarning(conflicts, linkingNames = []) {
    if (!conflicts.length) return '';
    const quoted = (item) => t('common.quoted', { text: item.name });
    const removed = conflicts.filter((item) => item.change === 'removed').map(quoted);
    const changed = conflicts.filter((item) => item.change !== 'removed').map(quoted);
    const about = formatList([removed.length ? t('ports.linked.removing', { names: formatList(removed) }) : null, changed.length ? t('ports.linked.changing', { names: formatList(changed) }) : null].filter(Boolean));
    if (!linkingNames.length) return t('ports.linked.anyModel', { about });
    return t('ports.linked.openProjects', { count: linkingNames.length, names: formatList(linkingNames), about });
}
