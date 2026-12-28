/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/papers/convectionLoopControl.kjt: the thermal convection loop of Wang, Singer and Bau (1992), "Controlling chaos in a
// thermal convection loop", Journal of Fluid Mechanics 237, 479–498. A water-filled ring standing upright, heated over its lower half and
// cooled over its upper half, whose flow is chaotic above a critical heating; the paper's model, its equations (6)–(9):
//   du/dt = P (c − u),   dc/dt = −u s − c,   ds/dt = u c − s + Ra W1,   W1 = −1 − (K / Ra) (c − c̄),
// with u the flow rate, c and s the temperature differences between the 3 and 9 o'clock and the 6 and 12 o'clock positions, and the
// heating Ra W1 changed in proportion to how far c is from its steady value c̄ = (Ra − 1)^½. The Loop node holds u, c and s; the Heater node
// holds the heating q = −Ra W1 = Ra + K (c − c̄), as one Update, worked out from c by the Controller relationship and fed to s by the Heating
// one, so the heater is a part of its own, as the experiment's computer-controlled power supply was. Run it with:
//   node scripts/generateConvectionLoopExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

// The paper's figure 10: P = 4, Ra = 50 (3.125 times the Rayleigh number at which the uncontrolled flow turns chaotic, 16), K = −35.
export const prandtl = 4;
export const rayleigh = 50;
export const gain = -35;
// When the controller is switched on, in the paper's time units, and the most the heater gives, 3 Ra (ours: the paper gives no limit).
export const switchOn = 9;
export const heaterLimit = 150;
export const start = Object.freeze({ u: 1, c: 1, s: 0 });
export const exampleRun = Object.freeze({
    id: 5, name: 'Thirty time units', globalTimeStep: 0.0001, outputInterval: 0.01, targetTime: 30, method: 'rungeKutta4'
});

function sharedParameters(switchAt) {
    return {
    prandtl: { id: 10, name: 'Loop Prandtl number', symbol: 'prandtl', displaySymbol: 'P', value: prandtl, unit: '', mode: 'constant' },
    rayleigh: { id: 11, name: 'Rayleigh number', symbol: 'rayleigh', displaySymbol: '\\mathrm{Ra}', value: rayleigh, unit: '', mode: 'live',
        control: { minimum: 1, maximum: 100, step: 0.5 } },
    gain: { id: 12, name: 'Controller gain', symbol: 'gain', displaySymbol: 'K', value: 0, unit: '', mode: 'live',
        control: { minimum: -40, maximum: 10, step: 0.1 }, schedule: { interpolation: 'hold', samples: [[0, 0], [switchAt, gain]] } },
    heaterLimit: { id: 13, name: 'Heater limit', symbol: 'heaterLimit', displaySymbol: 'q_{\\max}', value: heaterLimit, unit: '', mode: 'constant' }
    };
}

const linked = (id, entry) => {
    const { control, schedule, ...rest } = entry;
    return { ...rest, id, mode: entry.mode, sharedParameterId: entry.id };
};

function checked(latex, bindings) {
    const read = validateEquationLatex(latex, bindings);
    if (!read.valid) throw new Error(`${latex}: ${read.errors.join(' ')}`);
    return read.mathJson;
}

const loopId = 100;
const heaterId = 200;
const states = { u: 101, c: 102, s: 103, q: 201 };

function ownPart(id, stateId, symbol, latex, parameters) {
    const bindings = [
        { kind: 'state', nodeId: loopId, stateId: states.u, symbol: 'u' },
        { kind: 'state', nodeId: loopId, stateId: states.c, symbol: 'c' },
        { kind: 'state', nodeId: loopId, stateId: states.s, symbol: 's' },
        ...parameters.map((entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol }))
    ].filter((binding) => binding.kind === 'parameter' || new RegExp(`(^|[^a-zA-Z])${binding.symbol}([^a-zA-Z]|$)`).test(latex));
    return { id, state: symbol, expression: latex, expressionModel: { latex, bindings, output: { stateId }, mathJson: checked(latex, bindings) }, parameters };
}

function edge(id, name, source, target, latex, stateBindings, parameters, color) {
    const bindings = [...stateBindings, ...parameters.map((entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol }))];
    return {
        id, name, source, target, directionality: 'directed', enabled: true, equation: latex,
        equationModel: { latex, output: { role: 'target', stateId: target.stateId }, bindings, mathJson: checked(latex, bindings) },
        parameters, appearance: { color, offset: 0 }
    };
}

export function convectionLoopProject({ runs = [exampleRun], gainSchedule = true, switchAt = switchOn } = {}) {
    const shared = sharedParameters(switchAt);
    const parameters = Object.values(shared).map((entry) => {
        if (entry !== shared.gain || gainSchedule) return { ...entry };
        const { schedule, ...rest } = entry;
        return { ...rest, value: gain };
    });
    const byId = new Map(parameters.map((entry) => [entry.id, entry]));
    const parameter = (id, entry) => linked(id, byId.get(entry.id));
    const loop = {
        id: loopId, name: 'Loop', type: 'Thermal convection loop', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0],
        states: [
            { id: states.u, name: 'Flow rate', symbol: 'u', initialValue: start.u, unit: '', kind: 'rate' },
            { id: states.c, name: 'Temperature difference 3 to 9 o\'clock', symbol: 'c', initialValue: start.c, unit: '', kind: 'rate' },
            { id: states.s, name: 'Temperature difference 6 to 12 o\'clock', symbol: 's', initialValue: start.s, unit: '', kind: 'rate' }
        ],
        sourceTerms: [
            ownPart(104, states.u, 'u', '\\mathrm{prandtl}\\,(c-u)', [parameter(105, shared.prandtl)]),
            ownPart(106, states.c, 'c', '-u\\,s-c', []),
            ownPart(107, states.s, 's', 'u\\,c-s', [])
        ],
        appearance: { type: 'primitive', shape: 'cylinder', color: '#3f7fae' }
    };
    const heater = {
        id: heaterId, name: 'Heater', type: 'Controlled heater', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, -5, 0],
        states: [{ id: states.q, name: 'Heating', symbol: 'q', initialValue: rayleigh, unit: '', kind: 'update' }],
        sourceTerms: [],
        appearance: { type: 'primitive', shape: 'box', color: '#c8553d' }
    };
    const controller = edge(300, 'Controller', { nodeId: loopId, stateId: states.c }, { nodeId: heaterId, stateId: states.q },
        '\\min\\left(\\max\\left(\\mathrm{rayleigh}+\\mathrm{gain}\\,\\left(\\mathrm{sourceC}-\\sqrt{\\max\\left(\\mathrm{rayleigh}-1,0\\right)}\\right),0\\right),\\mathrm{heaterLimit}\\right)',
        [{ kind: 'state', role: 'source', nodeId: loopId, stateId: states.c, symbol: 'sourceC' }],
        [parameter(301, shared.rayleigh), parameter(302, shared.gain), parameter(303, shared.heaterLimit)], '#c8553d');
    const heating = edge(310, 'Heating', { nodeId: heaterId, stateId: states.q }, { nodeId: loopId, stateId: states.s }, '-\\mathrm{sourceQ}',
        [{ kind: 'state', role: 'source', nodeId: heaterId, stateId: states.q, symbol: 'sourceQ' }], [], '#d98b54');
    return {
        format: 'konjugate', version: 1, ownership: exampleOwnership('Convection Loop Control'), metadata: { units: 'SI' },
        sharedParameters: parameters,
        runConfigurations: runs.map((run) => ({ ...run })),
        activeRunConfigurationId: runs[0].id,
        nodes: [loop, heater],
        edges: [controller, heating]
    };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'papers', 'convectionLoopControl.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(convectionLoopProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
