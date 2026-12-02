/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { derivedShortName, foldStates, foldedName, mergeOwnParts, relationshipLatexInReaderNames, renameSymbols, shortNames } from '../src/stateEquations.mjs';

test('a node\'s short name is its last letter or number, or its initials, unless a person gave it one, and is unique', () => {
    assert.equal(derivedShortName('Ground pivot A'), 'A');
    assert.equal(derivedShortName('Pump 2'), '2');
    assert.equal(derivedShortName('Battery module'), 'BM');
    assert.equal(derivedShortName('Tank'), 'T');
    const names = shortNames([{ id: 1, name: 'Battery module' }, { id: 2, name: 'Battery module' }, { id: 3, name: 'Crank pin B', shortName: 'BM' }]);
    assert.equal(names.get(3), 'BM', 'A short name a person gave is kept.');
    assert.equal(new Set(names.values()).size, 3, 'Every short name is unique.');
});

test('a relationship\'s part reads in its reader\'s names, and what is stored is unchanged', () => {
    // Crank drive X, four-bar linkage: Ground pivot A → Crank pin B, landing on B's x.
    const nodes = [
        { id: 1, name: 'Ground pivot A', states: [{ id: 2, symbol: 'x' }, { id: 3, symbol: 'y' }] },
        { id: 27, name: 'Crank pin B', states: [{ id: 28, symbol: 'x' }, { id: 29, symbol: 'y' }] }
    ];
    const edge = { source: { nodeId: 1 }, target: { nodeId: 27 } };
    const bindings = [{ symbol: 'sourceY', kind: 'state', role: 'source', stateId: 3 }, { symbol: 'targetY', kind: 'state', role: 'target', stateId: 29 }, { symbol: 'angularVelocity', kind: 'parameter' }];
    const stored = String.raw`-\mathrm{angularVelocity} \cdot \left(\mathrm{targetY} - \mathrm{sourceY}\right)`;
    const names = shortNames(nodes);
    assert.equal(relationshipLatexInReaderNames(stored, bindings, edge, nodes, 27, names), String.raw`-\mathrm{angularVelocity} \cdot \left(y - y_{\mathrm{A}}\right)`, 'On Crank pin B, its own y is bare and Ground pivot A\'s is y_A.');
    assert.equal(relationshipLatexInReaderNames(stored, bindings, edge, nodes, null, names), String.raw`-\mathrm{angularVelocity} \cdot \left(y_{\mathrm{B}} - y_{\mathrm{A}}\right)`, 'On the relationship, both ends are named.');
    assert.equal(stored, String.raw`-\mathrm{angularVelocity} \cdot \left(\mathrm{targetY} - \mathrm{sourceY}\right)`);
});

test('renaming leaves commands and longer words alone', () => {
    assert.equal(renameSymbols(String.raw`k\cdot x+\mathrm{kx}`, new Map([['x', 'y_{A}'], ['k', '\\kappa']])), String.raw`\kappa\cdot y_{A}+\mathrm{kx}`);
});

test('renaming goes by what the reader reads: a longer name in scope, a function and a \\text keep their letters, and the rest stays as typed', async () => {
    const { displaySymbolsToStored, readerLatexToStored } = await import('../src/stateEquations.mjs');
    const scope = (...symbols) => symbols.map((symbol) => ({ symbol }));
    // temperature is a name in scope: its t is not the time's t.
    assert.equal(renameSymbols(String.raw`temperature-t`, new Map([['t', String.raw`\mathrm{time}`]]), scope('temperature', 't')), String.raw`temperature-\mathrm{time}`);
    // \exp and \text{otherwise} have no x or t in them; a/b stays a/b.
    assert.equal(renameSymbols(String.raw`\exp(x)/2+\begin{cases}x&x>0\\0&\text{otherwise}\end{cases}`, new Map([['x', 'y_{\\mathrm{A}}']]), scope('x')),
        String.raw`\exp(y_{\mathrm{A}})/2+\begin{cases}y_{\mathrm{A}}&y_{\mathrm{A}}>0\\0&\text{otherwise}\end{cases}`);
    // A display symbol written back where it stands, in a script with braces.
    const parameters = [{ symbol: 'angularVelocity', displaySymbol: '\\omega' }];
    assert.equal(displaySymbolsToStored(String.raw`e^{-\omega t}+x^\omega`, parameters, scope('t', 'x')), String.raw`e^{-\mathrm{angularVelocity} t}+x^{\mathrm{angularVelocity}}`);
    // Typed in a reader's names with \frac and spacing: only the names change.
    const nodes = [{ id: 26, states: [{ id: 1, symbol: 'y' }] }, { id: 27, states: [{ id: 2, symbol: 'y' }] }];
    const edge = { source: 26, target: 27 };
    const bindings = [{ kind: 'state', role: 'source', nodeId: 26, stateId: 1, symbol: 'sourceY' }, { kind: 'state', role: 'target', nodeId: 27, stateId: 2, symbol: 'targetY' },
        { kind: 'parameter', symbol: 'k' }];
    const names = new Map([[26, 'A'], [27, 'B']]);
    assert.equal(readerLatexToStored(String.raw`k\,\frac{y_B - y_{A}}{2}`, bindings, edge, nodes, null, names), String.raw`k\,\frac{\mathrm{targetY} - \mathrm{sourceY}}{2}`);
});

test('states nothing changes fold while they come together with one start value and unit, and their names read as one', () => {
    const states = [
        { id: 1, label: 'X position', initialValue: 1, unit: 'm' },
        { id: 2, label: 'Roll', initialValue: 0, unit: 'rad' }, { id: 3, label: 'Pitch', initialValue: 0, unit: 'rad' }, { id: 4, label: 'Yaw', initialValue: 0, unit: 'rad' },
        { id: 5, label: 'X velocity', initialValue: 0, unit: 'm/s' }, { id: 6, label: 'Y velocity', initialValue: 0, unit: 'm/s' }
    ];
    const lines = foldStates(states, (state) => state.id !== 1);
    assert.deepEqual(lines.map((line) => [line.folded, line.states.map((state) => state.id)]), [[false, [1]], [true, [2, 3, 4]], [true, [5, 6]]]);
    assert.equal(foldedName(['Roll', 'Pitch', 'Yaw']), 'Roll, pitch, yaw');
    assert.equal(foldedName(['X velocity', 'Y velocity', 'Z velocity']), 'X, Y, Z velocity');
    assert.equal(foldedName(['SOC', 'Temperature']), 'SOC, temperature');
});

test('several own parts on one state become one sum, their parameters together and a clash renamed in its part', () => {
    const merged = mergeOwnParts([
        { latex: String.raw`k\cdot\mathrm{temperature}`, bindings: [{ symbol: 'k', kind: 'parameter' }], parameters: [{ id: 1, name: 'Gain', symbol: 'k', value: 2, mode: 'constant' }] },
        { latex: String.raw`a-k`, bindings: [{ symbol: 'k', kind: 'parameter' }], parameters: [{ id: 2, name: 'Offset', symbol: 'k', value: 5, mode: 'constant' }, { id: 3, name: 'a', symbol: 'a', value: 1, mode: 'constant' }] }
    ]);
    assert.equal(merged.latex, String.raw`k\cdot\mathrm{temperature}+\left(a-\mathrm{k2}\right)`);
    assert.deepEqual(merged.parameters.map((parameter) => [parameter.symbol, parameter.value]), [['k', 2], ['k2', 5], ['a', 1]]);
    assert.deepEqual(merged.bindings.map((binding) => binding.symbol), ['k', 'k2']);
});

test('a part typed in a reader\'s names is stored in the relationship\'s own, however its subscripts are written', async () => {
    const { readerLatexToStored, relationshipLatexInReaderNames: inReader } = await import('../src/stateEquations.mjs');
    const nodes = [
        { id: 1, name: 'Ground pivot A', states: [{ id: 2, symbol: 'x' }, { id: 3, symbol: 'y' }] },
        { id: 27, name: 'Crank pin B', states: [{ id: 28, symbol: 'x' }, { id: 29, symbol: 'y' }] }
    ];
    const edge = { source: { nodeId: 1 }, target: { nodeId: 27 } };
    const bindings = [{ symbol: 'sourceY', kind: 'state', role: 'source', stateId: 3 }, { symbol: 'targetY', kind: 'state', role: 'target', stateId: 29 }];
    const names = shortNames(nodes);
    const stored = String.raw`-\mathrm{angularVelocity}\cdot\left(\mathrm{targetY}-\mathrm{sourceY}\right)`;
    // On the relationship's card both ends are named; written back, it is what was stored.
    assert.equal(readerLatexToStored(inReader(stored, bindings, edge, nodes, null, names), bindings, edge, nodes, null, names), stored);
    for (const typed of [String.raw`y_B-y_A`, String.raw`y_{B}-y_{A}`, String.raw`\mathrm{y}_{\mathrm{B}}-\mathrm{y}_{\mathrm{A}}`, String.raw`y_{\mathrm{B}}-y_{\mathrm{A}}`]) {
        assert.equal(readerLatexToStored(typed, bindings, edge, nodes, null, names), String.raw`\mathrm{targetY}-\mathrm{sourceY}`, typed);
    }
    // On Crank pin B's own card its y is bare.
    assert.equal(readerLatexToStored(String.raw`y-y_A`, bindings, edge, nodes, 27, names), String.raw`\mathrm{targetY}-\mathrm{sourceY}`);
    // A command, a parameter and a state of no end are left as written.
    assert.equal(readerLatexToStored(String.raw`\cdot k\sqrt{y_C}`, bindings, edge, nodes, null, names), String.raw`\cdot k\sqrt{y_C}`);
});

test('a parameter shown by its display symbol is written back by its symbol, and one without stays as it is', async () => {
    const { displaySymbolsToStored, relationshipLatexInReaderNames: inReader, readerLatexToStored } = await import('../src/stateEquations.mjs');
    const parameters = [{ symbol: 'angularVelocity', displaySymbol: '\\omega' }, { symbol: 'k' }, { symbol: 'gain', displaySymbol: 'K' }];
    assert.equal(displaySymbolsToStored(String.raw`-\omega\cdot\omegaX+K\cdot k`, parameters), String.raw`-\mathrm{angularVelocity}\cdot\omegaX+\mathrm{gain}\cdot k`);
    const nodes = [{ id: 1, name: 'Ground pivot A', states: [{ id: 3, symbol: 'y' }] }, { id: 27, name: 'Crank pin B', states: [{ id: 29, symbol: 'y' }] }];
    const edge = { source: { nodeId: 1 }, target: { nodeId: 27 } };
    const bindings = [{ symbol: 'sourceY', kind: 'state', role: 'source', stateId: 3 }, { symbol: 'targetY', kind: 'state', role: 'target', stateId: 29 }];
    const names = shortNames(nodes);
    const stored = String.raw`-\mathrm{angularVelocity}\cdot\left(\mathrm{targetY}-\mathrm{sourceY}\right)`;
    const shown = inReader(stored, bindings, edge, nodes, null, names, parameters);
    assert.equal(shown, String.raw`-\omega\cdot\left(y_{\mathrm{B}}-y_{\mathrm{A}}\right)`);
    assert.equal(readerLatexToStored(shown, bindings, edge, nodes, null, names, parameters), stored);
});

test('a part of a state\'s equation shows its sign between it and the parts before it, outside the part, and its LaTeX the same', async () => {
    const { signedPart } = await import('../src/stateEquations.mjs');
    // One term starting with a minus gives it as its sign; brackets, fractions and exponents keep theirs.
    assert.deepEqual(signedPart(String.raw`-\omega \cdot \left(y - y_{\mathrm{A}}\right)`), { sign: '−', latex: String.raw`\omega \cdot \left(y - y_{\mathrm{A}}\right)` });
    assert.deepEqual(signedPart(String.raw`\mathrm{k}\cdot x`), { sign: '+', latex: String.raw`\mathrm{k}\cdot x` });
    assert.deepEqual(signedPart(String.raw`-\frac{a-b}{c}`), { sign: '−', latex: String.raw`\frac{a-b}{c}` });
    assert.deepEqual(signedPart('-e^{-x}'), { sign: '−', latex: 'e^{-x}' });
    // A sum keeps its own signs: −a + b is not −(a + b).
    assert.deepEqual(signedPart('-a+b'), { sign: '+', latex: '-a+b' });
    assert.deepEqual(signedPart('a-b'), { sign: '+', latex: 'a-b' });
    // Taken away whole (the other end of a relationship running both ways): its sign turned, a sum bracketed.
    assert.deepEqual(signedPart('a', { negated: true }), { sign: '−', latex: 'a' });
    assert.deepEqual(signedPart('-a', { negated: true }), { sign: '+', latex: 'a' });
    assert.deepEqual(signedPart('a-b', { negated: true }), { sign: '−', latex: String.raw`\left(a-b\right)` });
    assert.deepEqual(signedPart('-a+b', { negated: true }), { sign: '−', latex: String.raw`\left(-a+b\right)` });
});

test('a symbol an equation uses that nothing defines can be made a parameter, named readably, set to 1', async () => {
    const { parameterForSymbol, symbolsToAddAsParameters } = await import('../src/stateEquations.mjs');
    // Only what a parameter's symbol may be, and not one already there.
    assert.deepEqual(symbolsToAddAsParameters(['k', 'K', 'k_2', 'damping', 'k', 'x'], ['x']), ['k', 'damping']);
    assert.deepEqual(parameterForSymbol('k'), { name: 'Parameter k', symbol: 'k', value: 1, unit: '', mode: 'constant' });
    assert.equal(parameterForSymbol('k2').name, 'Parameter k2');
    assert.equal(parameterForSymbol('dampingRatio').name, 'Damping ratio');
    assert.equal(parameterForSymbol('damping').name, 'Damping');
    assert.deepEqual(parameterForSymbol('omega'), { name: 'Omega', symbol: 'omega', value: 1, unit: '', mode: 'constant', displaySymbol: '\\omega' });
});
