/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes the examples of index reduction (docs/proposals/algebraicConstraints.md, Higher index: refuse first, then reduce; stage 7): models
// whose conditions or balances hold only values that change through their rates, which Konjugate differentiates in time and keeps by
// projection at every accepted step.
//
//   examples/cartesianPendulum.kjt    a pendulum in x and y, its rod's length a condition and the rod's force found (index 3), beside the
//                                     same pendulum in its angle
//
//   node scripts/generateIndexReductionExamples.mjs

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { markAlgebraicStates } from '../src/algebraicStates.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';
import { createExample, parameter, read, state, time } from './indexReductionExampleParts.mjs';

const root = join(import.meta.dirname, '..');

// Growth the model is meant to have (docs/projectSchema.md, intendedGrowth): the start's growth warning shown as a note with its reason.
function withIntendedGrowth(document, reason, rate) {
    const { runConfigurations, activeRunConfigurationId, nodes, edges, ...head } = document;
    return { ...head, intendedGrowth: { reason, rate }, runConfigurations, activeRunConfigurationId, nodes, edges };
}

// ---- Cartesian pendulum ------------------------------------------------------------------------------------------------------------------
// A bob of mass m on a rigid rod of length L from a pivot at the origin, in x (right) and y (up):
//   x' = vx,  y' = vy,  m vx' = -T x / L,  m vy' = -m g - T y / L,  x² + y² = L²
// T, the rod's force (positive pulling), is found: the condition reads only x and y, which change through their rates, so it is
// differentiated twice (x vx + y vy = 0, then the speeds' rates, where T appears): index 3. Released from rest at 2 rad from the bottom,
// as benchmarks/mechanical/pendulum; beside it the same pendulum in its angle θ (θ' = ω, ω' = -(g/L) sin θ), whose x = L sin θ and
// y = -L cos θ the bob must follow. The rod's force is then m g (3 cos θ - 2 cos θ0) exactly.
export const cartesianPendulumValues = Object.freeze({ mass: 1, length: 1, gravity: 9.81, angle: 2 });
export const cartesianPendulumRun = Object.freeze({
    name: 'Ten seconds', globalTimeStep: 0.01, outputInterval: 0.01, targetTime: 10, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 }
});

export function cartesianPendulumProject() {
    const v = cartesianPendulumValues;
    const model = createExample('Cartesian Pendulum');
    const bob = model.node('Bob', {
        type: 'Pendulum bob', position: [0, 0, 0], color: '#2f6970',
        description: 'A bob on a rigid rod from a pivot at the origin, written in x and y. Its rod\'s length is a condition (Holds at every instant); the rod\'s force is found so that it holds. The speeds start near: a start off the circle\'s tangent is moved onto it the least distance.',
        states: [
            { symbol: 'x', name: 'X position', initialValue: v.length * Math.sin(v.angle), unit: 'm' },
            { symbol: 'y', name: 'Y position', initialValue: -v.length * Math.cos(v.angle), unit: 'm', startsNear: true },
            { symbol: 'vx', name: 'X velocity', initialValue: 0, unit: 'm/s', startsNear: true },
            { symbol: 'vy', name: 'Y velocity', initialValue: 0, unit: 'm/s', startsNear: true },
            { symbol: 'tension', name: 'Rod force', initialValue: 0, unit: 'N', kind: 'found' }
        ]
    });
    const mass = () => parameter('Mass', v.mass, 'kg', { displaySymbol: 'm' });
    const length = () => parameter('Rod length', v.length, 'm', { displaySymbol: 'L' });
    model.term(bob, 'x', '\\mathrm{vx}', { vx: state(bob, 'vx') });
    model.term(bob, 'y', '\\mathrm{vy}', { vy: state(bob, 'vy') });
    model.term(bob, 'vx', '-\\frac{\\mathrm{tension}\\cdot x}{\\mathrm{mass}\\cdot \\mathrm{length}}', { tension: state(bob, 'tension'), x: state(bob, 'x'), mass: mass(), length: length() });
    model.term(bob, 'vy', '-\\mathrm{gravity}-\\frac{\\mathrm{tension}\\cdot y}{\\mathrm{mass}\\cdot \\mathrm{length}}', {
        gravity: parameter('Gravity', v.gravity, 'm/s^2', { displaySymbol: 'g' }), tension: state(bob, 'tension'), y: state(bob, 'y'), mass: mass(), length: length()
    });
    model.condition(bob, 'rod', 'x^{2}+y^{2}', '\\mathrm{length}^{2}', { x: state(bob, 'x'), y: state(bob, 'y'), length: length() });
    const angle = model.node('Pendulum in its angle', {
        type: 'Pendulum', position: [4, 0, 0], color: '#8a6f3d', shape: 'cylinder',
        description: 'The same pendulum written in its angle from the bottom, for comparison: the bob\'s x should be L sin θ and its y −L cos θ.',
        states: [
            { symbol: 'theta', name: 'Angle', initialValue: v.angle, unit: 'rad' },
            { symbol: 'omega', name: 'Angular velocity', initialValue: 0, unit: 'rad/s' }
        ]
    });
    model.term(angle, 'theta', '\\omega', { omega: state(angle, 'omega') });
    model.term(angle, 'omega', '-\\frac{\\mathrm{gravity}}{\\mathrm{length}}\\cdot \\sin\\left(\\theta\\right)', {
        gravity: parameter('Gravity', v.gravity, 'm/s^2', { displaySymbol: 'g' }), length: length(), theta: state(angle, 'theta')
    });
    return withIntendedGrowth(model.document({ runConfigurations: [structuredClone(cartesianPendulumRun)] }),
        'Released above the horizontal, the bob starts where a pendulum is unstable: it falls away from there before it swings.', 2.02);
}


// ---- Ideal gear drive train (MSL Rotational.Examples.First) ---------------------------------------------------------------------------
// A motor's inertia J1 driven by 10 sin(2π 5 t) N m, an ideal gear of ratio 10 into an inertia J2 with a bearing damper d, a spring c into
// a load J3 (Modelica.Mechanics.Rotational.Examples.First, MSL 4.1.0). The gear is rigid: ω1 = ratio ω2 holds at every instant, and the
// torque τ it passes to J2 (τ / ratio taken from the motor) is found. The condition reads only the speeds, which change through their rates,
// so it is differentiated once (index 2: a linear constraint, which the method keeps to rounding; projection is only a safeguard).
//   J1 ω1' = M(t) − τ / ratio,  J2 ω2' = τ − d ω2 + c (φ3 − φ2),  J3 ω3' = c (φ2 − φ3),  φi' = ωi
export const idealGearValues = Object.freeze({ amplitude: 10, frequency: 5, motorInertia: 0.1, ratio: 10, gearInertia: 2, damping: 10, stiffness: 1e4, loadInertia: 2 });
export const idealGearRun = Object.freeze({
    name: 'One second', globalTimeStep: 0.002, outputInterval: 0.002, targetTime: 1, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 }
});

export function idealGearDriveTrainProject() {
    const v = idealGearValues;
    const model = createExample('Ideal Gear Drive Train');
    const inertia = (name, position, description) => model.node(name, {
        type: 'Inertia', position, color: '#5d7885', shape: 'cylinder', description,
        states: [{ symbol: 'phi', name: 'Angle', initialValue: 0, unit: 'rad' }, { symbol: 'w', name: 'Angular velocity', initialValue: 0, unit: 'rad/s' }]
    });
    const motor = inertia('Motor inertia', [-6, 0, 0], 'The motor\'s rotor (inertia1 in the Modelica model), driven by a sine torque. The gear takes the torque it passes on, divided by its ratio.');
    const gear = model.node('Ideal gear', {
        type: 'Ideal gear', position: [-3, 2, 0], color: '#c4915d', shape: 'box',
        description: 'The ideal gear between the motor and inertia2. It holds no state of its own: its torque is found at every instant so that the motor turns exactly ratio times as fast as inertia2 (the Ideal gear ratio relationship\'s condition).',
        states: [{ symbol: 'torque', name: 'Torque', initialValue: 0, unit: 'N*m', kind: 'found' }]
    });
    const second = inertia('Inertia 2', [0, 0, 0], 'inertia2 in the Modelica model: on the gear\'s slow side, with a bearing damper to the ground and the spring to the load.');
    const load = inertia('Load inertia', [6, 0, 0], 'The load (inertia3), turned through the spring.');
    for (const node of [motor, second, load]) model.term(node, 'phi', 'w', { w: state(node, 'w') });
    model.term(motor, 'w', '\\frac{\\mathrm{amplitude}\\cdot \\sin\\left(2\\cdot \\pi\\cdot \\mathrm{frequency}\\cdot t\\right)}{\\mathrm{inertia}}', {
        amplitude: parameter('Torque amplitude', v.amplitude, 'N*m', { mode: 'live', control: { minimum: 0, maximum: 20, step: 0.5 } }),
        frequency: parameter('Frequency', v.frequency, 'Hz', { displaySymbol: 'f' }), t: time, inertia: parameter('Motor inertia', v.motorInertia, 'kg*m^2', { displaySymbol: 'J' })
    });
    model.term(second, 'w', '-\\frac{d\\cdot w}{\\mathrm{inertia}}', { d: parameter('Bearing damping', v.damping, 'N*m*s/rad'), w: state(second, 'w'), inertia: parameter('Inertia', v.gearInertia, 'kg*m^2', { displaySymbol: 'J' }) });
    const ratio = () => parameter('Gear ratio', v.ratio, '', { displaySymbol: 'i' });
    model.edge('Gear torque on the motor', gear, motor, {
        state: 'w', latex: '-\\frac{\\mathrm{sourceTorque}}{\\mathrm{ratio}\\cdot \\mathrm{inertia}}', uses: { sourceTorque: state(gear, 'torque'), ratio: ratio(), inertia: parameter('Motor inertia', v.motorInertia, 'kg*m^2', { displaySymbol: 'J' }) },
        description: 'The gear\'s torque, divided by its ratio, taken from the motor.', color: '#c4915d'
    });
    model.edge('Gear torque on inertia 2', gear, second, {
        state: 'w', latex: '\\frac{\\mathrm{sourceTorque}}{\\mathrm{inertia}}', uses: { sourceTorque: state(gear, 'torque'), inertia: parameter('Inertia', v.gearInertia, 'kg*m^2', { displaySymbol: 'J' }) },
        description: 'The gear\'s torque, passed to inertia2.', color: '#c4915d'
    });
    const holds = model.edge('Ideal gear ratio', motor, second, {
        sourceState: 'w', state: 'w', description: 'Holds the gear\'s ratio: the motor turns exactly ratio times as fast as inertia2, at every instant. It adds nothing to either inertia; the gear\'s torque is found so that it holds.', color: '#c4915d'
    });
    model.condition(holds, 'ratio', '\\mathrm{sourceW}', '\\mathrm{ratio}\\cdot \\mathrm{targetW}', { sourceW: state(motor, 'w'), targetW: state(second, 'w'), ratio: ratio() });
    for (const [from, to, inertiaValue] of [[load, second, v.gearInertia], [second, load, v.loadInertia]]) {
        model.edge(`Spring torque on ${to.document.name.toLowerCase()}`, from, to, {
            state: 'w', latex: '\\frac{c\\cdot \\left(\\mathrm{sourcePhi}-\\mathrm{targetPhi}\\right)}{\\mathrm{inertia}}',
            uses: { c: parameter('Spring stiffness', v.stiffness, 'N*m/rad'), sourcePhi: state(from, 'phi'), targetPhi: state(to, 'phi'), inertia: parameter('Inertia', inertiaValue, 'kg*m^2', { displaySymbol: 'J' }) },
            description: 'The spring between inertia2 and the load, 10⁴ N m/rad.', color: '#5d7885'
        });
    }
    return model.document({ runConfigurations: [structuredClone(idealGearRun)] });
}

// ---- Incompressible pump suction ---------------------------------------------------------------------------------------------------------
// examples/pumpSuctionHydraulics.kjt with its artificial compressibility taken out: the same tank, pipes (inertance, Darcy–Weisbach friction
// with the explicit Colebrook approximation, the static head), the same pump demand and the same NPSH readouts, but the two junctions' and
// the pump's pressures are balances (0 = what flows in − what flows out) instead of capacitances charged by the flows' imbalance. Each balance
// reads only the pipes' flows, which change through their rates (fluid inertia), so it is differentiated once (index 2) and the pressures are
// found at every instant: continuity holds exactly, the flows all equal the pump's demand, and each pressure is what the pipes' momentum
// equations need. The linear damping the compressible version adds only to keep explicit Euler stable is taken out as well (there is no
// oscillation left to damp); the pump's demand, a Python program there, is an equation here, since a balance that must be differentiated
// cannot pass through a program:
//   0 = Q_pump(t) − Q3 with Q_pump = Q_mean π min(1, t / t_ramp) max(0, sin(2π f t)).
export const pumpSuctionDemand = Object.freeze({ meanFlow: 0.00003753866734722222, frequency: 1.65, rampTime: 1 });
export const pumpSuctionRun = Object.freeze({
    name: 'Twenty seconds', globalTimeStep: 0.01, outputInterval: 0.02, targetTime: 20, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-9 }
});

export async function pumpSuctionIncompressibleProject() {
    const original = JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', 'pumpSuctionHydraulics.kjt')))).content);
    const document = structuredClone(original);
    document.ownership = exampleOwnership('Pump Suction Incompressible');
    const node = (name) => document.nodes.find((candidate) => candidate.name === name);
    for (const each of document.nodes) {
        each.numerics = { substepsPerGlobalStep: 1 };
        for (const entry of each.states) entry.kind ??= 'rate';
    }
    // The junctions' and the pump's pressures: balances of the flows reaching them.
    for (const name of ['Suction Manifold Junction', 'Branch Junction', 'Pump']) node(name).states.find((entry) => entry.symbol === 'pressure').kind = 'algebraic';
    // The flows, around 1e-4 m³/s, measured to their own absolute tolerance.
    for (const name of ['Suction Line 1', 'Suction Line 2', 'Suction Line 3']) node(name).states[0].numerics = { absoluteTolerance: 1e-13 };
    node('Suction Manifold Junction').description = 'Where Suction Line 1 meets Suction Line 2. Its pressure is found at every instant so that what flows in equals what flows out (0 = the sum of what reaches it): the water is incompressible and the junction holds none.';
    node('Branch Junction').description = 'The reducer from the 2" run to the 1/2" pump branch. Its pressure is found at every instant so that what flows in equals what flows out.';
    node('Pump').description = 'The pump\'s suction side. Its pressure is found at every instant so that Suction Line 3 delivers exactly what the plunger draws (its own part, the demand, taken out); npshHead, pressureAveraged and npshDesign read it as in the compressible version.';
    // The pipes' own parts: friction and the static head, without the damping added for explicit Euler.
    for (const name of ['Suction Line 1', 'Suction Line 2', 'Suction Line 3']) {
        const term = node(name).sourceTerms[0];
        const latex = term.expressionModel.latex.replace(/-[0-9.]+\\cdot\\mathrm\{flowRate\}\}\{/, '}{');
        if (latex === term.expressionModel.latex) throw new Error(`${name}: no damping term found.`);
        term.expression = latex;
        term.expressionModel = { ...term.expressionModel, latex, mathJson: read(latex, term.expressionModel.bindings) };
    }
    // Each flow reaching a junction or the pump enters its balance as it is, no longer divided by a capacitance.
    for (const edge of document.edges) {
        const target = document.nodes.find((candidate) => candidate.id === edge.target.nodeId);
        const kind = target.states.find((entry) => entry.id === edge.equationModel.output.stateId).kind;
        if (kind !== 'algebraic') continue;
        const latex = edge.equationModel.latex.startsWith('-') ? '-\\mathrm{sourceFlowRate}' : '\\mathrm{sourceFlowRate}';
        const bindings = edge.equationModel.bindings.filter((binding) => binding.kind !== 'parameter');
        edge.parameters = [];
        edge.equation = latex;
        edge.equationModel = { ...edge.equationModel, latex, bindings, mathJson: read(latex, bindings) };
    }
    // The pump's demand, as an equation of time.
    const pump = node('Pump');
    const pressure = pump.states.find((entry) => entry.symbol === 'pressure');
    const programTerm = pump.sourceTerms.find((term) => term.state === 'pressure');
    const d = pumpSuctionDemand;
    const parameters = [
        { id: programTerm.id + 1000, name: 'Mean flow', symbol: 'meanFlow', displaySymbol: 'Q_{mean}', value: d.meanFlow, unit: 'm^3/s', mode: 'constant' },
        { id: programTerm.id + 1001, name: 'Shaft frequency', symbol: 'frequency', displaySymbol: 'f', value: d.frequency, unit: 'Hz', mode: 'constant' },
        { id: programTerm.id + 1002, name: 'Ramp time', symbol: 'rampTime', displaySymbol: 't_{ramp}', value: d.rampTime, unit: 's', mode: 'constant' }
    ];
    const bindings = [{ kind: 'time', symbol: 't' }, ...parameters.map((entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol }))];
    const latex = '-\\mathrm{meanFlow}\\cdot \\pi\\cdot \\min\\left(1,\\frac{t}{\\mathrm{rampTime}}\\right)\\cdot \\max\\left(0,\\sin\\left(2\\cdot \\pi\\cdot \\mathrm{frequency}\\cdot t\\right)\\right)';
    pump.sourceTerms[pump.sourceTerms.indexOf(programTerm)] = {
        id: programTerm.id, state: 'pressure', expression: latex, expressionModel: { latex, bindings, output: { stateId: pressure.id }, mathJson: read(latex, bindings) }, parameters
    };
    document.runConfigurations = [{ id: original.runConfigurations[0].id, ...structuredClone(pumpSuctionRun) }];
    document.activeRunConfigurationId = original.runConfigurations[0].id;
    return markAlgebraicStates(document);
}

// ---- Slider crank driven by a torque ------------------------------------------------------------------------------------------------------
// A crank pin B (mass m_B) on a rigid crank of length r about a fixed pivot A, a rigid connecting rod of length l from B to a slider C (mass
// m_C) running along the x axis, the crank driven by a constant torque τ and the slider braked by a damper b. Every rod is a condition on
// positions, each with its force found: the crank's force F_c on B (tension positive, pulling B towards A), the connecting rod's F_r (tension
// positive), the guide's normal force N on C. Each condition reads only positions, which change through their speeds, so each is
// differentiated twice (index 3), the forces found from the speeds' rates and the positions and speeds moved back onto the rods after every
// step:
//   m_B v_B' = −F_c (B − A)/r + F_r (C − B)/l + (τ / r) n,  n = (−(y_B − y_A), x_B − x_A)/r
//   m_C v_C' = −F_r (C − B)/l + (−b v_xC, N)
//   |B − A| = r,  |C − B| = l,  y_C = 0
// It starts at rest with the crank straight up (B = (0, r), C = (√(l² − r²), 0)) and spins up until the damper takes all the torque's power.
export const sliderCrankValues = Object.freeze({ crank: 0.1, rod: 0.3, pinMass: 0.5, sliderMass: 1, torque: 1, damping: 5 });
export const sliderCrankRun = Object.freeze({
    name: 'Five seconds', globalTimeStep: 0.002, outputInterval: 0.002, targetTime: 5, method: 'dormandPrince54', tolerance: { relative: 1e-9, absolute: 1e-11 }
});

export function sliderCrankProject() {
    const v = sliderCrankValues;
    const model = createExample('Slider Crank');
    const point = (symbol, name, initialValue, unit, startsNear) => ({ symbol, name, initialValue, unit, ...(startsNear ? { startsNear } : {}) });
    const pivot = model.node('Ground pivot A', {
        type: 'Fixed pivot', position: [0, 0, 0], color: '#5d7885', shape: 'sphere',
        description: 'The crank\'s fixed pivot at the origin. Its position is held (Updates with nothing to update them), so projection never moves it.',
        states: [point('x', 'X position', 0, 'm'), point('y', 'Y position', 0, 'm')].map((entry) => ({ ...entry, kind: 'update' }))
    });
    const pin = model.node('Crank pin B', {
        type: 'Crank pin', position: [0, 3, 0], color: '#c8553d', shape: 'sphere',
        description: 'The crank pin, a point mass on the crank. The crank\'s force on it is found so that the crank keeps its length.',
        states: [point('x', 'X position', 0, 'm'), point('y', 'Y position', v.crank, 'm'), point('vx', 'X velocity', 0, 'm/s', true), point('vy', 'Y velocity', 0, 'm/s', true),
            { symbol: 'crankForce', name: 'Crank force', initialValue: 0, unit: 'N', kind: 'found' }]
    });
    const slider = model.node('Slider C', {
        type: 'Slider', position: [9, 0, 0], color: '#3f6fb0', shape: 'box',
        description: 'The slider, a point mass on a guide along the x axis, braked by a damper. The connecting rod\'s force and the guide\'s normal force are found so that the rod keeps its length and the slider stays on its guide.',
        states: [point('x', 'X position', Math.sqrt(v.rod ** 2 - v.crank ** 2), 'm', true), point('y', 'Y position', 0, 'm'), point('vx', 'X velocity', 0, 'm/s', true), point('vy', 'Y velocity', 0, 'm/s', true),
            { symbol: 'rodForce', name: 'Connecting rod force', initialValue: 0, unit: 'N', kind: 'found' },
            { symbol: 'normalForce', name: 'Guide force', initialValue: 0, unit: 'N', kind: 'found' }]
    });
    for (const body of [pin, slider]) {
        model.term(body, 'x', '\\mathrm{vx}', { vx: state(body, 'vx') });
        model.term(body, 'y', '\\mathrm{vy}', { vy: state(body, 'vy') });
    }
    model.term(slider, 'vx', '-\\frac{b\\cdot \\mathrm{vx}}{m}', { b: parameter('Damping', v.damping, 'N*s/m'), vx: state(slider, 'vx'), m: parameter('Slider mass', v.sliderMass, 'kg') });
    model.term(slider, 'vy', '\\frac{\\mathrm{normalForce}}{m}', { normalForce: state(slider, 'normalForce'), m: parameter('Slider mass', v.sliderMass, 'kg') });
    model.condition(slider, 'guide', 'y', '0', { y: state(slider, 'y') });
    const rod = (name, from, to, length, description) => {
        const holds = model.edge(name, from, to, { sourceState: 'x', state: 'x', description, color: '#c4915d' });
        model.condition(holds, 'length', '\\left(\\mathrm{targetX}-\\mathrm{sourceX}\\right)^{2}+\\left(\\mathrm{targetY}-\\mathrm{sourceY}\\right)^{2}', '\\mathrm{restLength}^{2}', {
            sourceX: state(from, 'x'), targetX: state(to, 'x'), sourceY: state(from, 'y'), targetY: state(to, 'y'), restLength: parameter('Rest length', length, 'm', { displaySymbol: 'L' })
        });
    };
    rod('Crank', pivot, pin, v.crank, `A rigid rod of ${v.crank} m from the pivot to the crank pin (the Rigid rod template): it only holds its length; the crank's force on B is found so that it holds.`);
    rod('Connecting rod', pin, slider, v.rod, `A rigid rod of ${v.rod} m from the crank pin to the slider (the Rigid rod template): it only holds its length; its force is found so that it holds.`);
    // The rods' forces and the torque on the masses, each a relationship reading both ends.
    for (const axis of ['X', 'Y']) {
        const lower = axis.toLowerCase();
        model.edge(`Crank force on B (${lower})`, pivot, pin, {
            state: `v${lower}`, latex: `-\\frac{\\mathrm{targetCrankForce}\\cdot \\left(\\mathrm{target${axis}}-\\mathrm{source${axis}}\\right)}{m\\cdot r}`,
            uses: { targetCrankForce: state(pin, 'crankForce'), [`target${axis}`]: state(pin, lower), [`source${axis}`]: state(pivot, lower), m: parameter('Pin mass', v.pinMass, 'kg'), r: parameter('Crank length', v.crank, 'm') },
            description: 'The crank\'s force on the pin, along the crank (tension pulls the pin towards the pivot).', color: '#c4915d'
        });
        const other = axis === 'X' ? 'Y' : 'X';
        model.edge(`Drive torque on B (${lower})`, pivot, pin, {
            state: `v${lower}`, latex: `${axis === 'X' ? '-' : ''}\\frac{\\tau\\cdot \\left(\\mathrm{target${other}}-\\mathrm{source${other}}\\right)}{m\\cdot r^{2}}`,
            uses: { tau: parameter('Drive torque', v.torque, 'N*m', { mode: 'live', control: { minimum: 0, maximum: 3, step: 0.1 } }), [`target${other}`]: state(pin, other.toLowerCase()), [`source${other}`]: state(pivot, other.toLowerCase()),
                m: parameter('Pin mass', v.pinMass, 'kg'), r: parameter('Crank length', v.crank, 'm') },
            description: 'The drive torque on the crank, as the force τ / r on the pin across the crank.', color: '#d98b54'
        });
        model.edge(`Rod force on B (${lower})`, slider, pin, {
            state: `v${lower}`, latex: `\\frac{\\mathrm{sourceRodForce}\\cdot \\left(\\mathrm{source${axis}}-\\mathrm{target${axis}}\\right)}{m\\cdot l}`,
            uses: { sourceRodForce: state(slider, 'rodForce'), [`source${axis}`]: state(slider, lower), [`target${axis}`]: state(pin, lower), m: parameter('Pin mass', v.pinMass, 'kg'), l: parameter('Rod length', v.rod, 'm') },
            description: 'The connecting rod\'s force on the pin, along the rod (tension pulls the pin towards the slider).', color: '#c4915d'
        });
        model.edge(`Rod force on C (${lower})`, pin, slider, {
            state: `v${lower}`, latex: `-\\frac{\\mathrm{targetRodForce}\\cdot \\left(\\mathrm{target${axis}}-\\mathrm{source${axis}}\\right)}{m\\cdot l}`,
            uses: { targetRodForce: state(slider, 'rodForce'), [`target${axis}`]: state(slider, lower), [`source${axis}`]: state(pin, lower), m: parameter('Slider mass', v.sliderMass, 'kg'), l: parameter('Rod length', v.rod, 'm') },
            description: 'The connecting rod\'s force on the slider, along the rod (tension pulls the slider towards the pin).', color: '#c4915d'
        });
    }
    return withIntendedGrowth(model.document({ runConfigurations: [structuredClone(sliderCrankRun)] }),
        'Driven from rest by a constant torque, the crank speeds up, the faster the further it turns from straight up (the slider\'s share of its inertia falls), until the damper takes all its power.', 5.68);
}

// ---- Andrews' squeezing mechanism ------------------------------------------------------------------------------------------------------
// The seven-body plane mechanism of Andrews and Hairer–Wanner (Solving Ordinary Differential Equations II, VII.7), as the IVP Test Set
// writes it (problem "andrews", Mazzia, Magherini and Bari): angles q = (β, Θ, γ, Φ, δ, Ω, ε), driven by a motor torque on β, a spring c0
// pulling one point, two closed loops. In its index 3 form:
//   q' = v,  v' = w,  0 = M(q) w + G(q)ᵀ λ − f(q, v),  0 = g(q)
// with M the 7 × 7 mass matrix, f the forces, g the six loop closures and G = ∂g/∂q. Here each acceleration w_i is a balance (0 = row i of
// M w + Gᵀλ − f), the six multipliers λ are found, and the six loop closures are conditions on the angles, which change through their rates:
// each is differentiated twice (index 3), the last level reading w. It starts from the test set's consistent values and runs over the test
// set's interval, 0.03 s, where the published reference (PSIDE at 1e-14) gives every angle.
export const andrewsConstants = Object.freeze({
    m1: 0.04325, m2: 0.00365, m3: 0.02373, m4: 0.00706, m5: 0.07050, m6: 0.00706, m7: 0.05498,
    xa: -0.06934, ya: -0.00227, xb: -0.03635, yb: 0.03273, xc: 0.014, yc: 0.072, c0: 4530,
    i1: 2.194e-6, i2: 4.410e-7, i3: 5.255e-6, i4: 5.667e-7, i5: 1.169e-5, i6: 5.667e-7, i7: 1.912e-5,
    d: 28e-3, da: 115e-4, e: 2e-2, ea: 1421e-5, rr: 7e-3, ra: 92e-5, l0: 7785e-5,
    ss: 35e-3, sa: 1874e-5, sb: 1043e-5, sc: 18e-3, sd: 2e-2, ta: 2308e-5, tb: 916e-5, u: 4e-2, ua: 1228e-5, ub: 449e-5,
    zf: 2e-2, zt: 4e-2, fa: 1421e-5, mom: 33e-3
});
// The test set's consistent start (y1 … y27) and its reference at t = 0.03 (y1 … y14; the test set measures y1 … y7).
export const andrewsStart = Object.freeze([
    -0.0617138900142764496358948458001, 0, 0.455279819163070380255912382449, 0.222668390165885884674473185609, 0.487364979543842550225598953530,
    -0.222668390165885884674473185609, 1.23054744454982119249735015568, 0, 0, 0, 0, 0, 0, 0,
    14222.4439199541138705911625887, -10666.8329399655854029433719415, 0, 0, 0, 0, 0,
    98.5668703962410896057654982170, -6.12268834425566265503114393122, 0, 0, 0, 0
]);
export const andrewsReference = Object.freeze({
    time: 0.03,
    angles: [0.1581077119629904e2, -0.1575637105984298e2, 0.4082224013073101e-1, -0.5347301163226948, 0.5244099658805304, 0.5347301163226948, 0.1048080741042263e1],
    speeds: [0.1139920302151208e4, -0.1424379294994111e4, 0.1103291221937134e2, 0.1929337464421385e2, 0.5735699284790808, -0.1929337464421385e2, 0.3231791658026955]
});
export const andrewsRun = Object.freeze({
    name: 'The test set\'s interval', globalTimeStep: 0.0001, outputInterval: 0.0001, targetTime: 0.03, method: 'dormandPrince54', tolerance: { relative: 1e-10, absolute: 1e-10 }
});
export const andrewsAngles = Object.freeze([
    ['beta', '\\beta', 'Crank angle β'], ['theta', '\\theta', 'Angle Θ'], ['gamma', '\\gamma', 'Angle γ'], ['phi', '\\phi', 'Angle Φ'],
    ['delta', '\\delta', 'Angle δ'], ['omega', '\\omega', 'Angle Ω'], ['epsilon', '\\epsilon', 'Angle ε']
]);

export function andrewsSqueezerProject() {
    const k = andrewsConstants;
    const model = createExample('Andrews Squeezer');
    const speed = (name) => `v${name[0].toUpperCase()}${name.slice(1)}`;
    const acceleration = (name) => `a${name[0].toUpperCase()}${name.slice(1)}`;
    const squeezer = model.node('Squeezer', {
        type: 'Mechanism', position: [0, 0, 0], color: '#8a6f3d', shape: 'cylinder',
        description: 'Andrews\' squeezing mechanism: seven bodies in a plane, written in their seven angles. Each acceleration is found by its row of the equations of motion (0 = M w + Gᵀλ − f), the six loop closures hold at every instant (Holds at every instant), and their six multipliers, the joints\' forces, are found.',
        states: [
            ...andrewsAngles.map(([name, , label], index) => ({ symbol: name, name: label, initialValue: andrewsStart[index], unit: 'rad' })),
            ...andrewsAngles.map(([name, , label], index) => ({ symbol: speed(name), name: `${label}, rate`, initialValue: andrewsStart[7 + index], unit: 'rad/s' })),
            ...andrewsAngles.map(([name, , label], index) => ({ symbol: acceleration(name), name: `${label}, acceleration`, initialValue: andrewsStart[14 + index], unit: 'rad/s^2', kind: 'algebraic' })),
            ...[1, 2, 3, 4, 5, 6].map((index) => ({ symbol: `lambda${index}`, name: `Multiplier ${index}`, initialValue: andrewsStart[20 + index], unit: 'N', kind: 'found' }))
        ]
    });
    const uses = Object.fromEntries(squeezer.document.states.map((entry) => [entry.symbol, state(squeezer, entry.symbol)]));
    const q = Object.fromEntries(andrewsAngles.map(([name, latex]) => [name, latex]));
    const v = (name) => `\\mathrm{${speed(name)}}`;
    const a = (name) => `\\mathrm{${acceleration(name)}}`;
    const lambda = (index) => `\\mathrm{lambda${index}}`;
    const n = (value) => String(value);
    const sin = (x) => `\\sin\\left(${x}\\right)`;
    const cos = (x) => `\\cos\\left(${x}\\right)`;
    const product = (...factors) => factors.join('\\cdot ');
    const sum = (...terms) => terms.filter(Boolean).map((term, index) => (index && !term.startsWith('-') ? `+${term}` : term)).join('');
    const group = (x) => `\\left(${x}\\right)`;
    for (const [name] of andrewsAngles) {
        model.term(squeezer, name, v(name), { [speed(name)]: uses[speed(name)] });
        model.term(squeezer, speed(name), a(name), { [acceleration(name)]: uses[acceleration(name)] });
    }
    const sbt = sin(`${q.beta}+${q.theta}`), cbt = cos(`${q.beta}+${q.theta}`);
    const spd = sin(`${q.phi}+${q.delta}`), cpd = cos(`${q.phi}+${q.delta}`);
    const soe = sin(`${q.omega}+${q.epsilon}`), coe = cos(`${q.omega}+${q.epsilon}`);
    const ee = k.e - k.ea, zz = k.zf - k.fa;
    // The mass matrix, row by row (symmetric), and its constant parts folded to one number each, as the test set's parameters give them.
    const M = Array.from({ length: 7 }, () => new Array(7).fill(null));
    M[0][0] = sum(n(k.m1 * k.ra ** 2 + k.m2 * (k.rr ** 2 + k.da ** 2) + k.i1 + k.i2), `-${product(n(2 * k.m2 * k.da * k.rr), cos(q.theta))}`);
    M[1][0] = sum(n(k.m2 * k.da ** 2 + k.i2), `-${product(n(k.m2 * k.da * k.rr), cos(q.theta))}`);
    M[1][1] = n(k.m2 * k.da ** 2 + k.i2);
    M[2][2] = n(k.m3 * (k.sa ** 2 + k.sb ** 2) + k.i3);
    M[3][3] = n(k.m4 * ee ** 2 + k.i4);
    M[4][3] = sum(n(k.m4 * ee ** 2 + k.i4), product(n(k.m4 * k.zt * ee), sin(q.phi)));
    M[4][4] = sum(n(k.m4 * (k.zt ** 2 + ee ** 2) + k.m5 * (k.ta ** 2 + k.tb ** 2) + k.i4 + k.i5), product(n(2 * k.m4 * k.zt * ee), sin(q.phi)));
    M[5][5] = n(k.m6 * zz ** 2 + k.i6);
    M[6][5] = sum(n(k.m6 * zz ** 2 + k.i6), `-${product(n(k.m6 * k.u * zz), sin(q.omega))}`);
    M[6][6] = sum(n(k.m6 * (zz ** 2 + k.u ** 2) + k.m7 * (k.ua ** 2 + k.ub ** 2) + k.i6 + k.i7), `-${product(n(2 * k.m6 * k.u * zz), sin(q.omega))}`);
    for (let i = 0; i < 7; i += 1) for (let j = i + 1; j < 7; j += 1) M[i][j] = M[j][i];
    // G = ∂g/∂q (6 × 7).
    const G = Array.from({ length: 6 }, () => new Array(7).fill(null));
    for (const row of [0, 2, 4]) { G[row][0] = sum(`-${product(n(k.rr), sin(q.beta))}`, product(n(k.d), sbt)); G[row][1] = product(n(k.d), sbt); }
    for (const row of [1, 3, 5]) { G[row][0] = sum(product(n(k.rr), cos(q.beta)), `-${product(n(k.d), cbt)}`); G[row][1] = `-${product(n(k.d), cbt)}`; }
    G[0][2] = `-${product(n(k.ss), cos(q.gamma))}`; G[1][2] = `-${product(n(k.ss), sin(q.gamma))}`;
    G[2][3] = `-${product(n(k.e), cpd)}`; G[2][4] = sum(`-${product(n(k.e), cpd)}`, product(n(k.zt), sin(q.delta)));
    G[3][3] = `-${product(n(k.e), spd)}`; G[3][4] = sum(`-${product(n(k.e), spd)}`, `-${product(n(k.zt), cos(q.delta))}`);
    G[4][5] = product(n(k.zf), soe); G[4][6] = sum(product(n(k.zf), soe), `-${product(n(k.u), cos(q.epsilon))}`);
    G[5][5] = `-${product(n(k.zf), coe)}`; G[5][6] = sum(`-${product(n(k.zf), coe)}`, `-${product(n(k.u), sin(q.epsilon))}`);
    // The forces: the motor's torque, the spring c0 between D (on body 3) and the fixed point C, and the bodies' inertial couplings.
    const xd = sum(product(n(k.sd), cos(q.gamma)), product(n(k.sc), sin(q.gamma)), n(k.xb - k.xc));
    const yd = sum(product(n(k.sd), sin(q.gamma)), `-${product(n(k.sc), cos(q.gamma))}`, n(k.yb - k.yc));
    const length = `\\sqrt{${group(xd)}^{2}+${group(yd)}^{2}}`;
    const spring = `${n(-k.c0)}\\cdot \\frac{${length}-${n(k.l0)}}{${length}}`;
    const f = [
        sum('\\mathrm{torque}', `-${product(n(k.m2 * k.da * k.rr), v('theta'), group(sum(v('theta'), product('2', v('beta')))), sin(q.theta))}`),
        product(n(k.m2 * k.da * k.rr), `${v('beta')}^{2}`, sin(q.theta)),
        product(spring, group(sum(product(group(xd), group(sum(product(n(k.sc), cos(q.gamma)), `-${product(n(k.sd), sin(q.gamma))}`))), product(group(yd), group(sum(product(n(k.sd), cos(q.gamma)), product(n(k.sc), sin(q.gamma)))))))),
        product(n(k.m4 * k.zt * ee), `${v('delta')}^{2}`, cos(q.phi)),
        `-${product(n(k.m4 * k.zt * ee), v('phi'), group(sum(v('phi'), product('2', v('delta')))), cos(q.phi))}`,
        `-${product(n(k.m6 * k.u * zz), `${v('epsilon')}^{2}`, cos(q.omega))}`,
        product(n(k.m6 * k.u * zz), v('omega'), group(sum(v('omega'), product('2', v('epsilon')))), cos(q.omega))
    ];
    andrewsAngles.forEach(([name], i) => {
        const inertial = andrewsAngles.map(([other], j) => (M[i][j] ? product(group(M[i][j]), a(other)) : null));
        const multipliers = [0, 1, 2, 3, 4, 5].map((row) => (G[row][i] ? product(group(G[row][i]), lambda(row + 1)) : null));
        const latex = sum(...inertial, ...multipliers, `-${group(f[i])}`);
        model.term(squeezer, acceleration(name), latex, { ...uses, ...(i === 0 ? { torque: parameter('Motor torque', k.mom, 'N*m', { displaySymbol: 'M_{mom}' }) } : {}) });
    });
    // The six loop closures.
    const closures = [
        ['loop 1, x', sum(product(n(k.rr), cos(q.beta)), `-${product(n(k.d), cbt)}`, `-${product(n(k.ss), sin(q.gamma))}`), k.xb],
        ['loop 1, y', sum(product(n(k.rr), sin(q.beta)), `-${product(n(k.d), sbt)}`, product(n(k.ss), cos(q.gamma))), k.yb],
        ['loop 2, x', sum(product(n(k.rr), cos(q.beta)), `-${product(n(k.d), cbt)}`, `-${product(n(k.e), spd)}`, `-${product(n(k.zt), cos(q.delta))}`), k.xa],
        ['loop 2, y', sum(product(n(k.rr), sin(q.beta)), `-${product(n(k.d), sbt)}`, product(n(k.e), cpd), `-${product(n(k.zt), sin(q.delta))}`), k.ya],
        ['loop 3, x', sum(product(n(k.rr), cos(q.beta)), `-${product(n(k.d), cbt)}`, `-${product(n(k.zf), coe)}`, `-${product(n(k.u), sin(q.epsilon))}`), k.xa],
        ['loop 3, y', sum(product(n(k.rr), sin(q.beta)), `-${product(n(k.d), sbt)}`, `-${product(n(k.zf), soe)}`, product(n(k.u), cos(q.epsilon))), k.ya]
    ];
    const angleUses = Object.fromEntries(andrewsAngles.map(([name]) => [name, uses[name]]));
    for (const [name, left, right] of closures) model.condition(squeezer, name, left, n(right), angleUses);
    return withIntendedGrowth(model.document({ runConfigurations: [structuredClone(andrewsRun)] }),
        'Driven by a constant motor torque with nothing to brake it, the mechanism speeds up from rest throughout its run.', 471);
}

export const examples = {
    cartesianPendulum: cartesianPendulumProject,
    idealGearDriveTrain: idealGearDriveTrainProject,
    pumpSuctionIncompressible: pumpSuctionIncompressibleProject,
    sliderCrank: sliderCrankProject,
    andrewsSqueezer: andrewsSqueezerProject
};

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const only = process.argv.slice(2);
    for (const [name, build] of Object.entries(examples)) {
        if (only.length && !only.includes(name)) continue;
        const path = join(root, 'examples', `${name}.kjt`);
        await writeFile(path, await encodeProjectFile(`${JSON.stringify(await build(), null, 4)}\n`));
        console.log(`Wrote ${path}.`);
    }
}
