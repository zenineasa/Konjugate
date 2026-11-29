// Copyright © 2026 Zenin Easa Panthakkalakath

// What an edit made in a node's, a relationship's or a relationship group's card did, said in plain words on the status line
// ("Added state Batman to Pump", "Changed Batman's unit to K"). Each change in a card commits through one place
// (renderer.mjs's changeNodeModel, changeEdgeModel, changeEdgeGroupModel), which is handed a description built here.

// A state by its name, or its symbol when it has none.
export function stateName(state) {
    return String(state?.label ?? '').trim() || String(state?.symbol ?? '').trim() || 'a state';
}

// A parameter, an input or an output by its name, or its symbol (key) when it has none.
export function itemName(item) {
    return String(item?.label ?? item?.name ?? '').trim() || String(item?.symbol ?? item?.key ?? '').trim() || 'it';
}

const possessive = (name) => `${name}'s`;
const phrase = (...words) => words.filter((word) => word !== undefined && word !== null && word !== '').join(' ');

export function added(kind, name, owner) {
    return phrase('Added', kind, name, owner ? `to ${owner}` : '');
}

export function removed(kind, name, owner) {
    return phrase('Removed', kind, name, owner ? `from ${owner}` : '');
}

export function renamed(kind, from, to) {
    return phrase('Renamed', kind, from, 'to', to);
}

// "Changed Batman's unit to K"; an emptied property is "Cleared Batman's unit".
export function changedTo(owner, property, value) {
    const text = value === undefined || value === null ? '' : String(value).trim();
    return text ? `Changed ${possessive(owner)} ${property} to ${text}` : `Cleared ${possessive(owner)} ${property}`;
}

// A change whose new value is too long or too structured to say: "Changed Pump's program".
export function changed(owner, property) {
    return `Changed ${possessive(owner)} ${property}`;
}

export function moved(name, offset, owner) {
    return phrase('Moved', name, offset < 0 ? 'up' : 'down', owner ? `in ${owner}` : '');
}

// A value with its unit, as the card shows it: "300 K".
export function valueWithUnit(value, unit) {
    return phrase(String(value ?? 0), String(unit ?? '').trim());
}

// One of a state's fields (as the card's inputs name them: name, symbol, value, unit), from the state before and after.
export function stateFieldChange(field, before, after) {
    if (field === 'name') return renamed('state', stateName(before), stateName(after));
    // An unnamed state whose symbol changed is called by the symbol it had.
    if (field === 'symbol') return changedTo(stateName({ ...after, symbol: before?.symbol }), 'symbol', after.symbol);
    const name = stateName(after);
    if (field === 'value') return changedTo(name, 'start value', valueWithUnit(after.initialValue, after.unit));
    if (field === 'unit') return changedTo(name, 'unit', after.unit);
    return changed(name, field);
}

// A parameter as it acts: a linked one's value, unit, mode and fitting are its shared parameter's.
function effectiveParameter(parameter, sharedParameters = []) {
    const shared = parameter?.sharedParameterId === undefined || parameter?.sharedParameterId === null
        ? null : sharedParameters.find((candidate) => candidate.id === parameter.sharedParameterId);
    return shared ? { ...parameter, value: shared.value, unit: shared.unit, mode: shared.mode, tuning: shared.tuning } : parameter ?? {};
}

const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// A parameter's row, committed as a whole: what changed in it, said as the one change, or as the parameter changed when several
// did ("Changed parameter k"). `sharedBefore`/`sharedAfter` are the project's shared parameters, for one linked to them.
export function parameterChange(beforeParameter, afterParameter, sharedBefore = [], sharedAfter = []) {
    const before = effectiveParameter(beforeParameter, sharedBefore);
    const after = effectiveParameter(afterParameter, sharedAfter);
    const name = itemName(after);
    const unit = String(after.unit ?? '').trim();
    const said = [];
    if (itemName(before) !== name) said.push(renamed('parameter', itemName(before), name));
    if ((before.symbol ?? '') !== (after.symbol ?? '')) said.push(changedTo(name, 'symbol', after.symbol));
    if ((before.displaySymbol ?? '') !== (after.displaySymbol ?? '')) said.push(changedTo(name, 'display symbol', after.displaySymbol));
    if ((before.sharedParameterId ?? null) !== (after.sharedParameterId ?? null)) {
        const shared = sharedAfter.find((candidate) => candidate.id === after.sharedParameterId);
        said.push(shared ? `Linked ${name} to shared parameter ${itemName(shared)}` : `Unlinked ${name} from its shared parameter`);
    } else {
        if (Number(before.value) !== Number(after.value)) said.push(changedTo(name, 'value', valueWithUnit(after.value, unit)));
        if (String(before.unit ?? '').trim() !== unit) said.push(changedTo(name, 'unit', unit));
        if ((before.mode ?? 'constant') !== (after.mode ?? 'constant')) said.push(after.mode === 'live' ? `Made ${name} live` : `Made ${name} constant`);
        else if (after.mode === 'live' && !sameJson(before.control, after.control)) said.push(changed(name, 'slider range'));
        if (Boolean(before.tuning) !== Boolean(after.tuning)) said.push(after.tuning ? `Made ${name} a fitting target` : `${name} is no longer a fitting target`);
        else if (after.tuning && !sameJson(before.tuning, after.tuning)) said.push(changedTo(name, 'fitting range', `${after.tuning.minimum} to ${after.tuning.maximum}`));
    }
    if (said.length === 1) return said[0];
    return said.length ? `Changed parameter ${name}` : null;
}

// A state offered outside the model as one of its ports, or no longer.
export function stateOffer(state, direction) {
    const name = stateName(state);
    if (!direction) return `Stopped offering ${name} outside`;
    const as = direction === 'in' ? 'an in port' : direction === 'out' ? 'an out port' : 'a port in and out';
    return `Offered ${name} outside as ${as}`;
}

// What the card's commit says, from the description it was handed: a string, or a function of the edited copy (and the copy
// before) for what is known only once it is made. Nothing is said when the edit changed nothing.
export function cardEditStatus(describe, before, after) {
    if (!describe) return null;
    if (before !== undefined && after !== undefined && JSON.stringify(before) === JSON.stringify(after)) return null;
    const text = typeof describe === 'function' ? describe(after, before) : describe;
    return text ? String(text) : null;
}
