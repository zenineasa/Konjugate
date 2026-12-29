/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/diodeClamp.kjt: the smallest model that needs a condition holding at every instant (docs/proposals/algebraicConstraints.md,
// The diode clamp). A sine source of 5 V at 50 Hz drives a junction through R1; a diode runs from the junction to ground, and R2 from the
// junction to a capacitor. The junction's voltage V is found at every instant ($0 =$, an algebraic state) so that the currents into it sum
// to zero; the diode's current Is (e^(V / VT) - 1) makes that equation one V cannot be put on the left of:
//   0 = (A sin(2 pi f t) - V) / R1 - Is (e^(V / VT) - 1) - (V - q / C) / R2,      dq/dt = (V - q / C) / R2.
// The capacitor holds its charge q (coulombs), so R2's one two-way relationship is the same current at both ends: subtracted from the
// junction's balance, added to the charge's rate. Equations are read by the app's own reader, so the file holds what the canvas would write.
// It opens ready to run: Stiff (Rodas5P) over five cycles, the charge given its own absolute tolerance (it is near 1e-5 C). Run it with:
//   node scripts/generateDiodeClampExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { markAlgebraicStates } from '../src/algebraicStates.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

export const diodeClampValues = Object.freeze({
    amplitude: 5, frequency: 50, sourceResistance: 1000, saturationCurrent: 1e-14, thermalVoltage: 0.025852, resistance: 1000, capacitance: 1e-5
});
export const diodeClampIds = Object.freeze({ junction: 1, voltage: 2, capacitor: 20, charge: 21, resistor: 30 });
export const diodeClampRun = Object.freeze({
    id: 50, name: 'Five cycles', globalTimeStep: 0.0005, outputInterval: 0.0005, targetTime: 0.1, method: 'rodas5p', tolerance: { relative: 1e-8, absolute: 1e-8 }
});

function read(latex, bindings) {
    const result = validateEquationLatex(latex, bindings);
    if (!result.valid) throw new Error(`${latex}: ${result.errors.join(' ')}`);
    return result.mathJson;
}
const parameterBinding = (parameter) => ({ kind: 'parameter', parameterId: parameter.id, symbol: parameter.symbol });

// `voltageKind`: "algebraic" for the example; the tutorial's starting model (examples/constraints/diodeClampToSolve.kjt) has it a Rate,
// for the person to choose 0 = on it.
export function diodeClampProject({ voltageKind = 'algebraic', title = 'Diode Clamp' } = {}) {
    const v = diodeClampValues;
    const ids = diodeClampIds;
    const own = [
        { id: 3, name: 'Amplitude', symbol: 'amplitude', displaySymbol: 'A', value: v.amplitude, unit: 'V', mode: 'live', control: { minimum: 0, maximum: 10, step: 0.1 } },
        { id: 4, name: 'Frequency', symbol: 'frequency', displaySymbol: 'f', value: v.frequency, unit: 'Hz', mode: 'constant' },
        { id: 5, name: 'Source resistance', symbol: 'sourceResistance', displaySymbol: 'R_1', value: v.sourceResistance, unit: 'Ω', mode: 'constant' },
        { id: 6, name: 'Saturation current', symbol: 'saturationCurrent', displaySymbol: 'I_s', value: v.saturationCurrent, unit: 'A', mode: 'constant' },
        { id: 7, name: 'Thermal voltage', symbol: 'thermalVoltage', displaySymbol: 'V_T', value: v.thermalVoltage, unit: 'V', mode: 'constant' }
    ];
    const ownLatex = '\\frac{\\mathrm{amplitude}\\cdot \\sin\\left(2\\cdot \\pi\\cdot \\mathrm{frequency}\\cdot t\\right)-\\mathrm{voltage}}{\\mathrm{sourceResistance}}-\\mathrm{saturationCurrent}\\cdot \\left(\\exp\\left(\\frac{\\mathrm{voltage}}{\\mathrm{thermalVoltage}}\\right)-1\\right)';
    const ownBindings = [{ kind: 'state', nodeId: ids.junction, stateId: ids.voltage, symbol: 'voltage' }, { kind: 'time', symbol: 't' }, ...own.map(parameterBinding)];
    const junction = {
        id: ids.junction, name: 'Junction', type: 'Junction', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [-3, 0, 0],
        description: 'Where the source branch, the diode and R2 meet. Its voltage is found at every instant so that the currents into it sum to zero: the source branch through R1 and the diode (its own part), and R2\'s current to the capacitor (the Resistor relationship, subtracted here).',
        states: [{ id: ids.voltage, name: 'Voltage', symbol: 'voltage', initialValue: 0, unit: 'V', kind: voltageKind }],
        sourceTerms: [{ id: 8, state: 'voltage', expression: ownLatex, expressionModel: { latex: ownLatex, bindings: ownBindings, output: { stateId: ids.voltage }, mathJson: read(ownLatex, ownBindings) }, parameters: own }],
        appearance: { type: 'primitive', shape: 'dot', color: '#3b6f8f' }
    };
    const capacitor = {
        id: ids.capacitor, name: 'Capacitor', type: 'Capacitor', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [3, 0, 0],
        description: 'The capacitor behind R2, holding its charge. Its voltage is the charge over its capacitance.',
        states: [{ id: ids.charge, name: 'Charge', symbol: 'charge', initialValue: 0, unit: 'coulomb', kind: 'rate', numerics: { absoluteTolerance: 1e-14 } }],
        sourceTerms: [],
        appearance: { type: 'primitive', shape: 'box', color: '#5a8fc4' }
    };
    const edgeParameters = [
        { id: 31, name: 'Resistance', symbol: 'resistance', displaySymbol: 'R_2', value: v.resistance, unit: 'Ω', mode: 'constant' },
        { id: 32, name: 'Capacitance', symbol: 'capacitance', displaySymbol: 'C', value: v.capacitance, unit: 'F', mode: 'constant' }
    ];
    const edgeLatex = '\\frac{\\mathrm{sourceVoltage}-\\frac{\\mathrm{targetCharge}}{\\mathrm{capacitance}}}{\\mathrm{resistance}}';
    const edgeBindings = [
        { kind: 'state', role: 'source', nodeId: ids.junction, stateId: ids.voltage, symbol: 'sourceVoltage' },
        { kind: 'state', role: 'target', nodeId: ids.capacitor, stateId: ids.charge, symbol: 'targetCharge' },
        ...edgeParameters.map(parameterBinding)
    ];
    const resistor = {
        id: ids.resistor, name: 'Resistor', source: { nodeId: ids.junction, stateId: ids.voltage }, target: { nodeId: ids.capacitor, stateId: ids.charge },
        directionality: 'bidirectional', enabled: true, equation: edgeLatex,
        description: 'R2: the current from the junction to the capacitor, (V − q/C) / R2. Running both ways, it is added to the capacitor\'s charge and subtracted from the junction\'s balance.',
        equationModel: { latex: edgeLatex, output: { role: 'target', stateId: ids.charge }, bindings: edgeBindings, mathJson: read(edgeLatex, edgeBindings) },
        parameters: edgeParameters, appearance: { color: '#c99a4a', offset: 0 }
    };
    return markAlgebraicStates({
        format: 'konjugate', version: 1, ownership: exampleOwnership(title), metadata: { units: 'SI' },
        runConfigurations: [{ ...diodeClampRun, tolerance: { ...diodeClampRun.tolerance } }], activeRunConfigurationId: diodeClampRun.id,
        nodes: [junction, capacitor], edges: [resistor]
    });
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const write = async (path, project) => {
        await writeFile(path, await encodeProjectFile(`${JSON.stringify(project, null, 4)}\n`));
        console.log(`Wrote ${path}.`);
    };
    await write(join(root, 'examples', 'diodeClamp.kjt'), diodeClampProject());
    await write(join(root, 'examples', 'constraints', 'diodeClampToSolve.kjt'), diodeClampProject({ voltageKind: 'rate', title: 'Diode Clamp To Solve' }));
}
