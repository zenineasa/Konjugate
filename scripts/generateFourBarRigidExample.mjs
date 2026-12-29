/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/fourBarLinkageRigid.kjt: the Four Bar Linkage example with rigid rods (docs/proposals/algebraicConstraints.md, A driven
// linkage, rigid), beside its spring version. It is the spring version's file (examples/fourBarLinkage.kjt) with two changes: the
// coupler-rocker pin C's x and y are found at every instant ($0 =$, algebraic states, so C's own x' = vx and y' = vy are gone), and its four
// spring-damper rods are two rods written as conditions, one on each of C's coordinates:
//   0 = (x_C - x_B)^2 + (y_C - y_B)^2 - L_BC^2   (Coupler rod, Crank pin B -> C, on x_C)
//   0 = (x_C - x_D)^2 + (y_C - y_D)^2 - L_DC^2   (Rocker rod, Ground pivot D -> C, on y_C)
// Which equation sits on which coordinate is bookkeeping: both are solved together for both. The crank still drives B on its circle, as a
// Rate, and C starts where the spring version starts, on the linkage's upper assembly branch, which Newton then follows. Run it with:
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
    for (const symbol of ['x', 'y']) stateOf(pin, symbol).kind = 'algebraic';
    // Every other state says its kind as the engine read it before (a Rate), since one state saying its kind makes the file say them all.
    for (const node of document.nodes) for (const state of node.states) state.kind ??= 'rate';
    pin.sourceTerms = pin.sourceTerms.filter((term) => !['x', 'y'].includes(term.state));
    pin.description = 'The coupler-rocker pin. Its x and y are found at every instant so that both rods keep their lengths: each rod is a condition, 0 = (distance)² − (length)², and the two are solved together, by Newton, wherever the model is evaluated.';
    const rod = (id, name, from, restLength, symbol) => {
        const source = document.nodes.find((node) => node.id === from);
        const parameters = [{ id: id + 1, name: 'Rod length', symbol: 'restLength', displaySymbol: 'L', value: restLength, unit: 'm', mode: 'constant' }];
        const latex = '\\left(\\mathrm{targetX}-\\mathrm{sourceX}\\right)^{2}+\\left(\\mathrm{targetY}-\\mathrm{sourceY}\\right)^{2}-\\mathrm{restLength}^{2}';
        const bindings = [
            ...['x', 'y'].flatMap((axis) => [
                { kind: 'state', role: 'source', nodeId: source.id, stateId: stateOf(source, axis).id, symbol: `source${axis.toUpperCase()}` },
                { kind: 'state', role: 'target', nodeId: pin.id, stateId: stateOf(pin, axis).id, symbol: `target${axis.toUpperCase()}` }
            ]),
            { kind: 'parameter', parameterId: id + 1, symbol: 'restLength' }
        ];
        const target = stateOf(pin, symbol);
        return {
            id, name, source: { nodeId: source.id, stateId: stateOf(source, 'x').id }, target: { nodeId: pin.id, stateId: target.id },
            directionality: 'directed', enabled: true, equation: latex,
            description: `A rigid rod of ${restLength} m from ${source.name} to ${pin.name}: the squared distance between them less the squared length, held at zero. It is written on C's ${symbol}, which is only where it is kept: the rods find x and y together.`,
            equationModel: { latex, output: { role: 'target', stateId: target.id }, bindings, mathJson: read(latex, bindings) },
            parameters, appearance: { color: '#c4915d', offset: 0 }
        };
    };
    const kept = document.edges.filter((edge) => edge.name.startsWith('Crank drive'));
    document.edges = [...kept, rod(fourBarIds.couplerRod, 'Coupler rod', fourBarIds.crankPin, 3, 'x'), rod(fourBarIds.rockerRod, 'Rocker rod', fourBarIds.pivotD, 2.5, 'y')];
    return markAlgebraicStates(document);
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'fourBarLinkageRigid.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(await fourBarRigidProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
