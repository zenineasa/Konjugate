/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A control room's tabs (src/twinTabs.mjs): kept as given, of the signals there are, and suggested from subsystems, from the source's
// paths, or as one tab.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeTabs, suggestTabs, tabsAbove } from '../src/twinTabs.mjs';
import { normalizeTwinSetup } from '../src/twinSetup.mjs';
import { twinOutline } from '../src/twinOutline.mjs';

test('tabs are kept with their names and the signals there are, and nothing else', () => {
    assert.equal(normalizeTabs(undefined, ['a']), null);
    assert.deepEqual(normalizeTabs([{ name: ' Boiler ', items: ['a', 'x', 'a'] }, { name: 'Boiler', items: ['b'] }, { name: '', items: ['b'] }, { name: 'Line 1' }], ['a', 'b']),
        [{ name: 'Boiler', items: ['a'] }, { name: 'Line 1', items: [] }]);
    const setup = normalizeTwinSetup({ source: { kind: 'push' }, mapping: [{ source: 'a', name: 'a', role: 'output', target: { kind: 'state', id: 2 } }],
        layout: { tabs: [{ name: 'One', items: ['a', 'gone'] }] } });
    assert.deepEqual(setup.layout.tabs, [{ name: 'One', items: ['a'] }]);
});

const node = (id, subsystemId, readsHeater = false) => ({ id, name: `Node ${id}`, ...(subsystemId ? { subsystemId } : {}), states: [{ id: id * 10, name: 'T', symbol: `t${id}` }],
    sourceTerms: readsHeater ? [{ id: id * 10 + 1, parameters: [{ id: id * 10 + 2, sharedParameterId: 900 + readsHeater }] }] : [] });
const measured = (count, source = (index) => `s${index}`) => Array.from({ length: count }, (_, index) => ({ name: `m${index}`, source: source(index), role: 'output', target: { kind: 'state', id: (index + 1) * 10 } }));

test('up to eight measured signals keep one column', () => {
    assert.equal(suggestTabs({ outline: twinOutline({ nodes: [] }), mapping: measured(tabsAbove) }), null);
});

test('tabs come from the top-level subsystems, an input in each whose nodes read it', () => {
    const document = {
        subsystems: [{ id: 1, name: 'Boiler' }, { id: 2, name: 'Line' }, { id: 3, name: 'Pump', parentSubsystemId: 2 }],
        nodes: Array.from({ length: 10 }, (_, index) => node(index + 1, index < 4 ? 1 : index < 8 ? 3 : null, index === 0 ? 1 : index === 5 ? 2 : false))
    };
    const mapping = [...measured(10), { name: 'gas', role: 'input', target: { kind: 'parameter', id: 901 } }, { name: 'speed', role: 'input', target: { kind: 'parameter', id: 902 } }, { name: 'outdoor', role: 'input', target: { kind: 'parameter', id: 999 } }];
    assert.deepEqual(suggestTabs({ outline: twinOutline(document), mapping, projectName: 'Plant' }), [
        { name: 'Boiler', items: ['m0', 'm1', 'm2', 'm3', 'gas', 'outdoor'] },
        { name: 'Line', items: ['m4', 'm5', 'm6', 'm7', 'speed', 'outdoor'] },
        { name: 'Plant', items: ['m8', 'm9', 'outdoor'] }
    ]);
});

test('without subsystems, from the first part of the source\'s paths that differs, and else one tab', () => {
    const document = { nodes: Array.from({ length: 12 }, (_, index) => node(index + 1)) };
    const byPath = measured(12, (index) => `plant/${index < 6 ? 'line1' : 'line2'}/sensor${index}`);
    assert.deepEqual(suggestTabs({ outline: twinOutline(document), mapping: [...byPath, { name: 'valve', source: 'plant/line2/valve', role: 'input', target: { kind: 'parameter', id: 1 } }] }).map(({ name, items }) => [name, items.length, items.includes('valve')]),
        [['line1', 6, false], ['line2', 7, true]]);
    assert.deepEqual(suggestTabs({ outline: twinOutline(document), mapping: measured(12), projectName: 'House' }), [{ name: 'House', items: measured(12).map((entry) => entry.name) }]);
});

test('a followed state drawn as a strip is kept in a tab and, with no tabs, in the layout\'s strips', () => {
    assert.deepEqual(normalizeTabs([{ name: 'Boiler', items: ['a', 'state:12', 'state:x', 'gone'] }], ['a']), [{ name: 'Boiler', items: ['a', 'state:12'] }]);
    const setup = normalizeTwinSetup({ source: { kind: 'push' }, mapping: [{ source: 'a', name: 'a', role: 'output', target: { kind: 'state', id: 2 } }],
        layout: { strips: ['state:7', 'a', 'state:7', 'state:'], pinned: ['state:7', 'a', 'nope'], tabs: [{ name: 'One', items: ['state:9'] }] } });
    assert.deepEqual([setup.layout.strips, setup.layout.pinned, setup.layout.tabs], [['state:7'], ['state:7', 'a'], [{ name: 'One', items: ['state:9'] }]]);
});
