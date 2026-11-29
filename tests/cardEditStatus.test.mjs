// Copyright © 2026 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    added, cardEditStatus, changed, changedTo, itemName, moved, parameterChange, removed, renamed, stateFieldChange, stateName, stateOffer, valueWithUnit
} from '../src/renderer/cardEditStatus.mjs';

test('a state is named by its name, or its symbol when it has none', () => {
    assert.equal(stateName({ label: 'Batman', symbol: 'x3' }), 'Batman');
    assert.equal(stateName({ label: '  ', symbol: 'x3' }), 'x3');
    assert.equal(stateName({ symbol: 'x3' }), 'x3');
    assert.equal(stateName(null), 'a state');
    assert.equal(itemName({ name: 'Gain', symbol: 'k' }), 'Gain');
    assert.equal(itemName({ name: '', symbol: 'k' }), 'k');
    assert.equal(itemName({ key: 'input1' }), 'input1');
});

test('adding, removing, renaming and moving name the thing and where it is', () => {
    assert.equal(added('state', 'Batman', 'Cold Segment 1 (Outlet)'), 'Added state Batman to Cold Segment 1 (Outlet)');
    assert.equal(removed('state', 'x3', 'Pump'), 'Removed state x3 from Pump');
    assert.equal(added('', 'Parameter 2', 'Pump'), 'Added Parameter 2 to Pump');
    assert.equal(renamed('state', 'New state', 'Batman'), 'Renamed state New state to Batman');
    assert.equal(renamed('', 'Pump', 'Fan'), 'Renamed Pump to Fan');
    assert.equal(moved('Batman', -1, 'Pump'), 'Moved Batman up in Pump');
    assert.equal(moved('equation 2', 1, 'Heat flow'), 'Moved equation 2 down in Heat flow');
});

test('a changed property says its new value, and an emptied one says it was cleared', () => {
    assert.equal(changedTo('Batman', 'unit', 'K'), "Changed Batman's unit to K");
    assert.equal(changedTo('Batman', 'unit', ''), "Cleared Batman's unit");
    assert.equal(changedTo('Pump', 'substeps per step', 4), "Changed Pump's substeps per step to 4");
    assert.equal(changedTo('Pump', 'substeps per step', 0), "Changed Pump's substeps per step to 0");
    assert.equal(changed('Pump', 'colour'), "Changed Pump's colour");
    assert.equal(valueWithUnit(300, 'K'), '300 K');
    assert.equal(valueWithUnit(0, ''), '0');
});

test('each of a state\'s fields is said by what it now is', () => {
    const before = { label: 'New state', symbol: 'x3', initialValue: 0, unit: '' };
    assert.equal(stateFieldChange('name', before, { ...before, label: 'Batman' }), 'Renamed state New state to Batman');
    const batman = { label: 'Batman', symbol: 'x3', initialValue: 0, unit: '' };
    assert.equal(stateFieldChange('symbol', batman, { ...batman, symbol: 'bat' }), "Changed Batman's symbol to bat");
    assert.equal(stateFieldChange('unit', batman, { ...batman, unit: 'K' }), "Changed Batman's unit to K");
    assert.equal(stateFieldChange('unit', { ...batman, unit: 'K' }, batman), "Cleared Batman's unit");
    assert.equal(stateFieldChange('value', batman, { ...batman, initialValue: 300, unit: 'K' }), "Changed Batman's start value to 300 K");
    // An unnamed state is named by its symbol, the one it had when the symbol is what changed.
    assert.equal(stateFieldChange('symbol', { symbol: 'x3' }, { symbol: 'y' }), "Changed x3's symbol to y");
    assert.equal(stateFieldChange('unit', { symbol: 'x3' }, { symbol: 'x3', unit: 'K' }), "Changed x3's unit to K");
});

test('a state offered outside says how, or that it no longer is', () => {
    const state = { label: 'Batman', symbol: 'x3' };
    assert.equal(stateOffer(state, 'in'), 'Offered Batman outside as an in port');
    assert.equal(stateOffer(state, 'out'), 'Offered Batman outside as an out port');
    assert.equal(stateOffer(state, 'both'), 'Offered Batman outside as a port in and out');
    assert.equal(stateOffer(state, ''), 'Stopped offering Batman outside');
});

test('a parameter row says the one thing that changed in it, or the parameter when several did', () => {
    const k = { id: 1, name: 'Gain', symbol: 'k', value: 1, unit: '', mode: 'constant' };
    assert.equal(parameterChange(k, { ...k, value: 2.5, unit: '' }), "Changed Gain's value to 2.5");
    assert.equal(parameterChange(k, { ...k, unit: 'W/K' }), "Changed Gain's unit to W/K");
    assert.equal(parameterChange(k, { ...k, name: 'Conductance' }), 'Renamed parameter Gain to Conductance');
    assert.equal(parameterChange(k, { ...k, symbol: 'g' }), "Changed Gain's symbol to g");
    assert.equal(parameterChange(k, { ...k, mode: 'live', control: { minimum: 0, maximum: 2, step: 0.1 } }), 'Made Gain live');
    assert.equal(parameterChange(k, { ...k, tuning: { minimum: 0, maximum: 2 } }), 'Made Gain a fitting target');
    assert.equal(parameterChange({ ...k, tuning: { minimum: 0, maximum: 2 } }, k), 'Gain is no longer a fitting target');
    assert.equal(parameterChange({ ...k, tuning: { minimum: 0, maximum: 2 } }, { ...k, tuning: { minimum: 0, maximum: 5 } }), "Changed Gain's fitting range to 0 to 5");
    assert.equal(parameterChange(k, { ...k, value: 3, unit: 'W' }), 'Changed parameter Gain');
    assert.equal(parameterChange(k, { ...k }), null);
});

test('a parameter linked to a shared one is said by its shared value, and linking says so', () => {
    const shared = [{ id: 9, name: 'Ambient', symbol: 'ambient', value: 20, unit: '°C', mode: 'constant' }];
    const own = { id: 1, name: 'Gain', symbol: 'k', value: 1, unit: '', mode: 'constant' };
    const linked = { ...own, sharedParameterId: 9 };
    assert.equal(parameterChange(own, linked, [], shared), 'Linked Gain to shared parameter Ambient');
    assert.equal(parameterChange(linked, { ...own, value: 20, unit: '°C' }, shared, shared), 'Unlinked Gain from its shared parameter');
    const sharedAfter = [{ ...shared[0], value: 25 }];
    assert.equal(parameterChange(linked, linked, shared, sharedAfter), "Changed Gain's value to 25 °C");
});

test('a card edit says its description once something changed, a function of the copies working it out', () => {
    assert.equal(cardEditStatus('Added state Batman to Pump', { states: [] }, { states: [{}] }), 'Added state Batman to Pump');
    assert.equal(cardEditStatus('Renamed Pump to Pump', { title: 'Pump' }, { title: 'Pump' }), null);
    assert.equal(cardEditStatus((after, before) => renamed('', before.title, after.title), { title: 'Pump' }, { title: 'Fan' }), 'Renamed Pump to Fan');
    assert.equal(cardEditStatus(null, { a: 1 }, { a: 2 }), null);
    assert.equal(cardEditStatus(() => null, { a: 1 }, { a: 2 }), null);
    // Without copies to compare (a change already known to be one), it is said as it is.
    assert.equal(cardEditStatus('Made x a rate'), 'Made x a rate');
});
