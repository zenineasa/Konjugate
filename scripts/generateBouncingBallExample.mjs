/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/bouncingBall.kjt: a ball dropped from 1 m that bounces back at 0.8 of its speed each time it reaches the floor, written as a
// reset on its velocity, "when h < 0 : v⁺ = −e·v" (docs/proposals/resetAtEvent.md), with a rest speed below which it stays on the floor.
// As Modelica's classic ball does, it has no reset of its height: the instant is located where the condition already holds, so at each
// bounce the ball is about 1e-12 m below the floor, which no plot shows (examples/bouncingBall.md says how to add h⁺ = 0 for tidiness).
// Its equations are read by the app's own reader, so the file holds what the canvas would write. Run it with:
//   node scripts/generateBouncingBallExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { resetBindingCandidates, resetFromFields } from '../src/resets.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

export const bouncingBall = Object.freeze({ height: 1, gravity: 9.81, restitution: 0.8, restSpeed: 0.1 });

const stateBinding = (id, symbol) => ({ kind: 'state', nodeId: 1, stateId: id, symbol });
const parameterBinding = (parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol });

function ownPart(id, stateId, state, latex, bindings, parameters = []) {
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return { id, state, expression: latex, expressionModel: { latex, bindings, output: { stateId }, mathJson: read.mathJson }, parameters };
}

export function bouncingBallProject() {
    const { height, gravity, restitution, restSpeed } = bouncingBall;
    const states = [
        { id: 2, name: 'Height', symbol: 'height', initialValue: height, unit: 'm', kind: 'rate' },
        { id: 3, name: 'Velocity', symbol: 'velocity', initialValue: 0, unit: 'm/s', kind: 'rate' }
    ];
    const gravityParameter = { id: 6, name: 'Gravity', symbol: 'gravity', displaySymbol: 'g', value: gravity, unit: 'm/s²', mode: 'constant' };
    const node = { id: 1, states: states.map((state) => ({ ...state, label: state.name })) };
    const reset = resetFromFields(node, {
        id: 7, stateId: 3,
        parameters: [
            { id: 8, name: 'Coefficient of restitution', symbol: 'restitution', displaySymbol: 'e', value: restitution, unit: '', mode: 'live',
                control: { minimum: 0, maximum: 1, step: 0.01 } },
            { id: 9, name: 'Rest speed', symbol: 'restSpeed', value: restSpeed, unit: 'm/s', mode: 'constant' }
        ]
    }, {
        condition: '\\mathrm{height} < 0',
        value: '\\begin{cases} -\\mathrm{restitution}\\,\\mathrm{velocity} & -\\mathrm{restitution}\\,\\mathrm{velocity} > \\mathrm{restSpeed} \\\\ 0 & \\text{otherwise} \\end{cases}'
    });
    if (!reset.when.mathJson || reset.value.mathJson === null) throw new Error('The reset could not be read.');
    // The reset's bindings: the states and parameters its two fields read (and the time, as every equation of the canvas has it).
    const used = new Set(reset.bindings.map((binding) => binding.symbol));
    reset.bindings = resetBindingCandidates(node, reset).filter((binding) => used.has(binding.symbol)).map(({ label, ...binding }) => binding);
    return {
        format: 'konjugate', version: 1, requires: ['resets'], ownership: exampleOwnership('Bouncing Ball'), metadata: { units: 'SI' },
        runConfigurations: [{ id: 30, name: 'Five seconds', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 5, method: 'rungeKutta4' }],
        activeRunConfigurationId: 30,
        nodes: [{
            id: 1, name: 'Ball', type: 'Point mass', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0], states,
            sourceTerms: [
                ownPart(4, 2, 'height', '\\mathrm{velocity}', [stateBinding(3, 'velocity')]),
                // Gravity pulls while the ball is above the floor or rising; resting on it, nothing does.
                ownPart(5, 3, 'velocity', '\\begin{cases} -\\mathrm{gravity} & \\mathrm{height} > 0 \\lor \\mathrm{velocity} > 0 \\\\ 0 & \\text{otherwise} \\end{cases}',
                    [stateBinding(2, 'height'), stateBinding(3, 'velocity'), parameterBinding(gravityParameter)], [gravityParameter])
            ],
            resets: [reset],
            appearance: { type: 'primitive', shape: 'sphere', color: '#c0613f' }
        }],
        edges: []
    };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'bouncingBall.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(bouncingBallProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
