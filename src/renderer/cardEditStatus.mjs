// Copyright © 2026 Zenin Easa Panthakkalakath

// What an edit made in a node's, a relationship's or a relationship group's card did, said in plain words on the status line
// ("Added state Batman to Pump", "Changed Batman's unit to K"). Each change in a card commits through one place
// (renderer.mjs's changeNodeModel, changeEdgeModel, changeEdgeGroupModel), which is handed a description built here.

import { t } from '../i18n.mjs';

// The words are the catalog's (src/locales, cardEdit.*): each sentence is one message, a kind of thing (state, parameter…) a select
// in it and a property (unit, colour…) a short message of its own, so a language orders them as it says them.

// A state by its name, or its symbol when it has none.
export function stateName(state) {
    return String(state?.label ?? '').trim() || String(state?.symbol ?? '').trim() || t('cardEdit.aState');
}

// A parameter, an input or an output by its name, or its symbol (key) when it has none.
export function itemName(item) {
    return String(item?.label ?? item?.name ?? '').trim() || String(item?.symbol ?? item?.key ?? '').trim() || t('cardEdit.it');
}

// The kinds of thing added, removed and renamed; another (or none, '') is said without a kind.
const kinds = new Set(['parameter', 'state', 'input', 'output', 'part', 'quantity', 'equation']);
const kindOf = (kind) => (kinds.has(kind) ? kind : 'none');

export function added(kind, name, owner) {
    const values = { kind: kindOf(kind), name: String(name ?? ''), owner };
    return owner ? t('cardEdit.addedTo', values) : t('cardEdit.added', values);
}

export function removed(kind, name, owner) {
    const values = { kind: kindOf(kind), name: String(name ?? ''), owner };
    return owner ? t('cardEdit.removedFrom', values) : t('cardEdit.removed', values);
}

export function renamed(kind, from, to) {
    return t('cardEdit.renamed', { kind: kindOf(kind), from: String(from ?? ''), to: String(to ?? '') });
}

// One of several equations' items by its kind and its symbol or number: "quantity q", "equation 2".
export const item = (kind, name) => (kind === 'quantity' ? t('cardEdit.item.quantity', { name: String(name ?? '') }) : t('cardEdit.item.equation', { name: String(name ?? '') }));

// A part added from a file: its number and the file's name.
export const partFromFile = (number, file) => t('cardEdit.item.partFromFile', { number: String(number), file });

// The properties a card changes, by the English name callers give: each said by its own message. One not listed is said as given.
const properties = {
    'absolute tolerance': 'absoluteTolerance', colour: 'colour', description: 'description', // i18n-ignore: field names, not shown 'display symbol': 'displaySymbol', equation: 'equation',
    'fitting range': 'fittingRange', integration: 'integration', 'output key': 'outputKey', prefix: 'prefix', shape: 'shape', 'short name': 'shortName',
    'slider range': 'sliderRange', 'start value': 'startValue', 'substeps per step': 'substepsPerStep', 'sweep limit': 'sweepLimit', symbol: 'symbol',
    type: 'type', unit: 'unit', value: 'value'
};
const propertyText = (property) => (Object.hasOwn(properties, property) ? t(`cardEdit.property.${properties[property]}`) : String(property ?? ''));

// The equation a node's state has, as a property: "Changed Pump's equation for Batman".
export const equationFor = (state) => t('cardEdit.property.equationFor', { state });

// "Changed Batman's unit to K"; an emptied property is "Cleared Batman's unit".
export function changedTo(owner, property, value) {
    const text = value === undefined || value === null ? '' : String(value).trim();
    const values = { owner: String(owner ?? ''), property: propertyText(property), value: text };
    return text ? t('cardEdit.changedTo', values) : t('cardEdit.cleared', values);
}

// A change whose new value is too long or too structured to say: "Changed Pump's program".
export function changed(owner, property) {
    return t('cardEdit.changed', { owner: String(owner ?? ''), property: propertyText(property) });
}

export function moved(name, offset, owner) {
    const values = { name: String(name ?? ''), direction: offset < 0 ? 'up' : 'down', owner };
    return owner ? t('cardEdit.movedIn', values) : t('cardEdit.moved', values);
}

// A value with its unit, as the card shows it: "300 K".
export function valueWithUnit(value, unit) {
    return [String(value ?? 0), String(unit ?? '').trim()].filter(Boolean).join(' ');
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

// A fitting range, as "0 to 5".
export const fittingRange = (tuning) => t('cardEdit.fittingRange', { minimum: String(tuning.minimum), maximum: String(tuning.maximum) });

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
        said.push(shared ? t('cardEdit.linkedShared', { name, shared: itemName(shared) }) : t('cardEdit.unlinkedShared', { name }));
    } else {
        if (Number(before.value) !== Number(after.value)) said.push(changedTo(name, 'value', valueWithUnit(after.value, unit)));
        if (String(before.unit ?? '').trim() !== unit) said.push(changedTo(name, 'unit', unit));
        if ((before.mode ?? 'constant') !== (after.mode ?? 'constant')) said.push(after.mode === 'live' ? t('cardEdit.madeLive', { name }) : t('cardEdit.madeConstant', { name }));
        else if (after.mode === 'live' && !sameJson(before.control, after.control)) said.push(changed(name, 'slider range'));
        if (Boolean(before.tuning) !== Boolean(after.tuning)) said.push(after.tuning ? t('cardEdit.madeFitted', { name }) : t('cardEdit.noLongerFitted', { name }));
        else if (after.tuning && !sameJson(before.tuning, after.tuning)) said.push(changedTo(name, 'fitting range', fittingRange(after.tuning)));
    }
    if (said.length === 1) return said[0];
    return said.length ? t('cardEdit.changedParameter', { name }) : null;
}

// A state offered outside the model as one of its ports, or no longer.
export function stateOffer(state, direction) {
    const name = stateName(state);
    if (!direction) return t('cardEdit.stoppedOffering', { name });
    return t('cardEdit.offered', { name, direction: direction === 'in' || direction === 'out' ? direction : 'both' });
}

// What the card's commit says, from the description it was handed: a string, or a function of the edited copy (and the copy
// before) for what is known only once it is made. Nothing is said when the edit changed nothing.
export function cardEditStatus(describe, before, after) {
    if (!describe) return null;
    if (before !== undefined && after !== undefined && JSON.stringify(before) === JSON.stringify(after)) return null;
    const text = typeof describe === 'function' ? describe(after, before) : describe;
    return text ? String(text) : null;
}
