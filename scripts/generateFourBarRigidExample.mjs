/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/fourBarLinkageRigid.kjt: the Four Bar Linkage example with rigid rods (docs/proposals/algebraicConstraints.md, A driven
// linkage, rigid), beside its spring version. It is the spring version's file (examples/fourBarLinkage.kjt) with two changes: the
// coupler-rocker pin C's x and y are found states (Conditions and found states: no equation of their own, so C's own x' = vx and y' = vy are
// gone), and its four spring-damper rods are two rigid rods, each a relationship that only holds its length, a condition of its own:
//   (x_C - x_B)^2 + (y_C - y_B)^2 = L_BC^2   (Coupler rod, Crank pin B -> C)
//   (x_C - x_D)^2 + (y_C - y_D)^2 = L_DC^2   (Rocker rod, Ground pivot D -> C)
// The two conditions find x_C and y_C together. The crank still drives B on its circle, as a Rate, and C starts where the spring version
// starts, on the linkage's upper assembly branch, which Newton then follows. Run it with:
//   node scripts/generateFourBarRigidExample.mjs

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { markAlgebraicStates } from '../src/algebraicStates.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');
export const fourBarIds = Object.freeze({ pivotA: 1, pivotD: 14, crankPin: 27, pin: 40, couplerRod: 57, rockerRod: 67 });

function read(latex, bindings) {
    const result = validateEquationLatex(latex, bindings);
    if (!result.valid) throw new Error(`${latex}: ${result.errors.join(' ')}`);
    return result.mathJson;
}

export async function fourBarRigidProject() {
    const spring = JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', 'fourBarLinkage.kjt')))).content);
    const document = structuredClone(spring);
    document.ownership = exampleOwnership('Four Bar Linkage Rigid');
    const pin = document.nodes.find((node) => node.id === fourBarIds.pin);
    const stateOf = (node, symbol) => node.states.find((state) => state.symbol === symbol);
    for (const symbol of ['x', 'y']) stateOf(pin, symbol).kind = 'found';
    // Every other state says its kind as the engine read it before (a Rate), since one state saying its kind makes the file say them all.
    for (const node of document.nodes) for (const state of node.states) state.kind ??= 'rate';
    pin.sourceTerms = pin.sourceTerms.filter((term) => !['x', 'y'].includes(term.state));
    pin.description = 'The coupler-rocker pin. Its x and y are found at every instant so that both rods keep their lengths: each rod holds a condition, (distance)² = (length)², and the two are met together, by Newton, wherever the model is evaluated.';
    const rod = (id, name, from, restLength) => {
        const source = document.nodes.find((node) => node.id === from);
        const parameters = [{ id: id + 1, name: 'Rod length', symbol: 'restLength', displaySymbol: 'L', value: restLength, unit: 'm', mode: 'constant' }];
        const left = '\\left(\\mathrm{targetX}-\\mathrm{sourceX}\\right)^{2}+\\left(\\mathrm{targetY}-\\mathrm{sourceY}\\right)^{2}';
        const right = '\\mathrm{restLength}^{2}';
        const bindings = [
            ...['x', 'y'].flatMap((axis) => [
                { kind: 'state', role: 'source', nodeId: source.id, stateId: stateOf(source, axis).id, symbol: `source${axis.toUpperCase()}` },
                { kind: 'state', role: 'target', nodeId: pin.id, stateId: stateOf(pin, axis).id, symbol: `target${axis.toUpperCase()}` }
            ]),
            { kind: 'parameter', parameterId: id + 1, symbol: 'restLength' }
        ];
        return {
            // In the order the app saves a relationship, so opening and saving the example changes nothing.
            id, name,
            description: `A rigid rod of ${restLength} m from ${source.name} to ${pin.name}. It adds nothing to either pin's equations: it only holds its length, a condition met at every instant by moving pin C's found x and y.`,
            source: { nodeId: source.id, stateId: stateOf(source, 'x').id }, target: { nodeId: pin.id, stateId: stateOf(pin, 'x').id },
            directionality: 'directed', enabled: true, equation: '',
            parameters,
            conditions: [{ id: id + 2, name: 'length', left: { latex: left, mathJson: read(left, bindings) }, right: { latex: right, mathJson: read(right, bindings) }, bindings }],
            appearance: { color: '#c4915d', offset: 0, waypoints: [] }
        };
    };
    const kept = document.edges.filter((edge) => edge.name.startsWith('Crank drive'));
    document.edges = [...kept, rod(fourBarIds.couplerRod, 'Coupler rod', fourBarIds.crankPin, 3), rod(fourBarIds.rockerRod, 'Rocker rod', fourBarIds.pivotD, 2.5)];
    return markAlgebraicStates(document);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'fourBarLinkageRigid.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(await fourBarRigidProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
