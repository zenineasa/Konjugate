/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The large stiff circuit of the algebraic-constraints checkpoint (docs/proposals/algebraicConstraints.md, The nested solve under Stiff): a
// resistor–capacitor–diode ladder of `size` junctions. A sine source drives junction 1 through Rs; each junction k has a diode to ground,
// a resistor R to junction k + 1, and a resistor Rc to its capacitor C_k to ground, the capacitances spread evenly in their logarithm from
// 10 µF to 1 nF so the time constants Rc C_k run from 10 ms to 1 µs (stiff). Each junction's voltage V_k is algebraic, Kirchhoff's current
// law at the junction, so the junctions are one block of `size` unknowns:
//
//   0 = [k = 1] (A sin(2 pi f t) - V_1) / Rs - Is (e^(V_k / VT) - 1) + (V_{k-1} - V_k) / R [k > 1] - (V_k - V_{k+1}) / R [k < size] - (V_k - q_k / C_k) / Rc
//   q_k' = (V_k - q_k / C_k) / Rc
//
// The same equations are written for OpenModelica (modelicaLadder) and for Julia (benchmarks/comparisons/julia/juliaRunner.jl, kind
// diodeLadder, with a singular mass matrix), the state vector [q_1 .. q_size, V_1 .. V_size].

import { createModel, difference, parameter, product, quotient, state, time } from '../../lib/project.mjs';

export const ladder = Object.freeze({
    amplitude: 5, frequency: 50, sourceResistance: 1000, saturationCurrent: 1e-14, thermalVoltage: 0.025852, resistance: 100, capacitorResistance: 1000,
    largestCapacitance: 1e-5, smallestCapacitance: 1e-9
});

// Rounded to 12 significant digits: a fractional power differs in its last bit between platforms (macOS and Linux CI), and the committed
// DiodeLadder500.mo, Konjugate's model and Julia's must hold the same numbers everywhere.
export const ladderCapacitance = (k, size) => Number((ladder.largestCapacitance * (ladder.smallestCapacitance / ladder.largestCapacitance) ** (size > 1 ? (k - 1) / (size - 1) : 0)).toPrecision(12));

export function buildLadder(size, { name = `Diode ladder, ${size} junctions` } = {}) {
    const model = createModel(name);
    const junctions = [];
    const capacitors = [];
    for (let k = 1; k <= size; ++k) {
        junctions.push(model.node(`Junction ${k}`, { type: 'Junction', position: [3 * k, 0, 0], states: [['v', 'Voltage', 0, 'V', 'algebraic']] }));
        capacitors.push(model.node(`Capacitor ${k}`, { type: 'Capacitor', position: [3 * k, -3, 0], states: [['q', 'Charge', 0, 'coulomb']] }));
    }
    const diodeCurrent = product('saturationCurrent', difference(['Exp', quotient('v', 'thermalVoltage')], 1));
    junctions.forEach((junction, index) => {
        const uses = { v: state(junction, 'v'), saturationCurrent: parameter('Saturation current', ladder.saturationCurrent, 'A'), thermalVoltage: parameter('Thermal voltage', ladder.thermalVoltage, 'V') };
        if (index === 0) {
            model.sourceTerm(junction, 'v', difference(quotient(difference(product('amplitude', ['Sin', product(2 * Math.PI, 'frequency', 't')]), 'v'), 'sourceResistance'), diodeCurrent), {
                ...uses, amplitude: parameter('Amplitude', ladder.amplitude, 'V'), frequency: parameter('Frequency', ladder.frequency, 'Hz'), t: time,
                sourceResistance: parameter('Source resistance', ladder.sourceResistance, 'Ω')
            });
        } else {
            model.sourceTerm(junction, 'v', ['Negate', diodeCurrent], uses);
        }
    });
    for (let index = 0; index + 1 < size; ++index) {
        const [from, to] = [junctions[index], junctions[index + 1]];
        model.edge(`Resistor ${index + 1}–${index + 2}`, from, to, 'v', quotient(difference('a', 'b'), 'resistance'),
            { a: state(from, 'v'), b: state(to, 'v'), resistance: parameter('Resistance', ladder.resistance, 'Ω') }, { twoWay: true });
    }
    junctions.forEach((junction, index) => {
        model.edge(`Capacitor resistor ${index + 1}`, junction, capacitors[index], 'q', quotient(difference('v', quotient('q', 'capacitance')), 'resistance'), {
            v: state(junction, 'v'), q: state(capacitors[index], 'q'), resistance: parameter('Resistance', ladder.capacitorResistance, 'Ω'),
            capacitance: parameter('Capacitance', ladderCapacitance(index + 1, size), 'F')
        }, { twoWay: true });
    });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 1e-3, outputInterval: 1e-3 } });
    return { document, charges: capacitors.map((node) => node.stateIds.q), voltages: junctions.map((node) => node.stateIds.v) };
}

// The same circuit as a Modelica model, its states and junction voltages as arrays q[size] and V[size].
export function modelicaLadder(size, name = `DiodeLadder${size}`, { nominalCharge = 1e-6 } = {}) {
    const p = ladder;
    const real = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));
    const capacitances = Array.from({ length: size }, (_unused, index) => real(ladderCapacitance(index + 1, size)));
    return `model ${name}
  // ${size}-junction resistor-capacitor-diode ladder (benchmarks/electrical/algebraicCircuits/ladder.mjs), written by that module.
  parameter Integer n = ${size};
  parameter Real A = ${real(p.amplitude)}, f = ${real(p.frequency)}, Rs = ${real(p.sourceResistance)}, Is = ${real(p.saturationCurrent)}, VT = ${real(p.thermalVoltage)};
  parameter Real R = ${real(p.resistance)}, Rc = ${real(p.capacitorResistance)};
  constant Real pi = ${Math.PI};
  parameter Real C[n] = {${capacitances.join(', ')}};
  Real q[n](each start = 0.0, each fixed = true, each nominal = ${real(nominalCharge)});
  Real V[n](each start = 0.0);
equation
  for k in 1:n loop
    der(q[k]) = (V[k] - q[k]/C[k])/Rc;
  end for;
  0 = (A*sin(2*pi*f*time) - V[1])/Rs - Is*(exp(V[1]/VT) - 1)${size > 1 ? ' - (V[1] - V[2])/R' : ''} - (V[1] - q[1]/C[1])/Rc;
${size > 2 ? `  for k in 2:n-1 loop
    0 = (V[k-1] - V[k])/R - (V[k] - V[k+1])/R - Is*(exp(V[k]/VT) - 1) - (V[k] - q[k]/C[k])/Rc;
  end for;
` : ''}${size > 1 ? `  0 = (V[n-1] - V[n])/R - Is*(exp(V[n]/VT) - 1) - (V[n] - q[n]/C[n])/Rc;
` : ''}end ${name};
`;
}
