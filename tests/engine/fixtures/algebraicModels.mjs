/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models with algebraic states (docs/proposals/algebraicConstraints.md, stage 2), built as the benchmarks build theirs
// (benchmarks/lib/project.mjs), each with what it is checked against.

import { createModel, difference, negate, parameter, product, quotient, state, sum, time } from '../../../benchmarks/lib/project.mjs';

// The diode clamp: a sine source through R1 into a junction, a diode from the junction to ground, and R2 from the junction to a capacitor.
// The junction's voltage V is algebraic: (A sin(2 pi f t) - V) / R1 - Is (e^(V / VT) - 1) - (V - q / C) / R2 = 0, the last part a two-way
// relationship into the capacitor's charge q (q' = (V - q / C) / R2), so both ends are in amperes.
export const diode = Object.freeze({ amplitude: 5, frequency: 50, sourceResistance: 1000, saturationCurrent: 1e-14, thermalVoltage: 0.025852, resistance: 1000, capacitance: 1e-5 });

export function diodeClamp({ name = 'Diode clamp', initialVoltage = 0 } = {}) {
    const model = createModel(name);
    const junction = model.node('Junction', { type: 'Junction', states: [['voltage', 'Voltage', initialVoltage, 'V', 'algebraic']] });
    const capacitor = model.node('Capacitor', { type: 'Capacitor', position: [3, 0, 0], states: [['charge', 'Charge', 0, 'coulomb']] });
    model.sourceTerm(junction, 'voltage', difference(
        quotient(difference(product('amplitude', ['Sin', product(2 * Math.PI, 'frequency', 't')]), 'voltage'), 'sourceResistance'),
        product('saturationCurrent', difference(['Exp', quotient('voltage', 'thermalVoltage')], 1))), {
        amplitude: parameter('Amplitude', diode.amplitude, 'V'), frequency: parameter('Frequency', diode.frequency, 'Hz'), t: time,
        voltage: state(junction, 'voltage'), sourceResistance: parameter('Source resistance', diode.sourceResistance, 'Ω'),
        saturationCurrent: parameter('Saturation current', diode.saturationCurrent, 'A'), thermalVoltage: parameter('Thermal voltage', diode.thermalVoltage, 'V')
    });
    model.edge('Resistor', junction, capacitor, 'charge', quotient(difference('sourceVoltage', quotient('targetCharge', 'capacitance')), 'resistance'), {
        sourceVoltage: state(junction, 'voltage'), targetCharge: state(capacitor, 'charge'),
        resistance: parameter('Resistance', diode.resistance, 'Ω'), capacitance: parameter('Capacitance', diode.capacitance, 'F')
    }, { twoWay: true });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 1e-4, outputInterval: 0.01 } });
    return { document, voltage: junction.stateIds.voltage, charge: capacitor.stateIds.charge, junction: junction.id, capacitor: capacitor.id };
}

// The junction's residual in amperes at (t, V, q).
export function diodeResidual(t, voltage, charge) {
    const { amplitude, frequency, sourceResistance, saturationCurrent, thermalVoltage, resistance, capacitance } = diode;
    return (amplitude * Math.sin(2 * Math.PI * frequency * t) - voltage) / sourceResistance
        - saturationCurrent * (Math.exp(voltage / thermalVoltage) - 1) - (voltage - charge / capacitance) / resistance;
}

// V at (t, q) by Newton from `guess`, to rounding.
export function diodeVoltage(t, charge, guess = 0) {
    const { saturationCurrent, thermalVoltage, sourceResistance, resistance } = diode;
    let voltage = guess;
    for (let iteration = 0; iteration < 100; iteration += 1) {
        const residual = diodeResidual(t, voltage, charge);
        const slope = -1 / sourceResistance - (saturationCurrent / thermalVoltage) * Math.exp(voltage / thermalVoltage) - 1 / resistance;
        const step = residual / slope;
        voltage -= Math.max(-0.5, Math.min(0.5, step));
        if (Math.abs(step) <= 1e-15 * Math.max(1, Math.abs(voltage))) break;
    }
    return voltage;
}

// The clamp's reference, independent of the engine: q' = (V(t, q) - q / C) / R2 by Runge–Kutta 4 at h = 1e-6, V by Newton at every stage.
// [{ time, voltage, charge }] at each of `times`.
export function diodeReference(times, step = 1e-6) {
    const { resistance, capacitance } = diode;
    let t = 0;
    let charge = 0;
    let guess = 0;
    const rate = (at, q) => {
        guess = diodeVoltage(at, q, guess);
        return (guess - q / capacitance) / resistance;
    };
    const out = [];
    for (const target of times) {
        while (t < target - step / 2) {
            const k1 = rate(t, charge);
            const k2 = rate(t + step / 2, charge + (step / 2) * k1);
            const k3 = rate(t + step / 2, charge + (step / 2) * k2);
            const k4 = rate(t + step, charge + step * k3);
            charge += (step / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
            t += step;
        }
        out.push({ time: target, charge, voltage: diodeVoltage(target, charge, guess) });
    }
    return out;
}

// A four-bar linkage, kinematic: ground L0, crank L1 turning at omega, coupler L2, rocker L3. The crank angle a is a Rate (a' = omega); the
// coupler's angle b and the rocker's angle c are algebraic, found so that the loop closes:
//   L1 cos a + L2 cos b - L3 cos c - L0 = 0 and L1 sin a + L2 sin b - L3 sin c = 0.
export const linkage = Object.freeze({ ground: 4, crank: 1, coupler: 3.5, rocker: 3, omega: 2 * Math.PI });

// The closed form at crank angle a, the upper branch: the coupler's far end B where the circles about the crank's end A (radius L2) and the
// ground pivot D (radius L3) meet. { coupler, rocker } angles.
export function linkageClosedForm(angle) {
    const { ground, crank, coupler, rocker } = linkage;
    const ax = crank * Math.cos(angle);
    const ay = crank * Math.sin(angle);
    const dx = ground - ax;
    const dy = -ay;
    const distance = Math.hypot(dx, dy);
    const along = (coupler * coupler - rocker * rocker + distance * distance) / (2 * distance);
    const across = Math.sqrt(coupler * coupler - along * along);
    const bx = ax + (along * dx - across * dy) / distance;
    const by = ay + (along * dy + across * dx) / distance;
    return { coupler: Math.atan2(by - ay, bx - ax), rocker: Math.atan2(by, bx - ground) };
}

export function fourBar({ name = 'Four-bar linkage, kinematic', offset = 0.05 } = {}) {
    const model = createModel(name);
    const start = linkageClosedForm(0);
    const node = model.node('Linkage', { type: 'Linkage', states: [
        ['a', 'Crank angle', 0, 'rad'], ['b', 'Coupler angle', start.coupler + offset, 'rad', 'found'], ['c', 'Rocker angle', start.rocker - offset, 'rad', 'found']
    ] });
    const lengths = () => ({ ground: parameter('Ground', linkage.ground, 'm'), crank: parameter('Crank', linkage.crank, 'm'),
        coupler: parameter('Coupler', linkage.coupler, 'm'), rocker: parameter('Rocker', linkage.rocker, 'm') });
    const angles = { a: state(node, 'a'), b: state(node, 'b'), c: state(node, 'c') };
    model.sourceTerm(node, 'a', 'omega', { omega: parameter('Crank speed', linkage.omega, 'rad/s') });
    const { ground, crank, coupler, rocker } = lengths();
    // The loop closes: the crank and coupler reach where the rocker does, along x and along y (two conditions of the linkage's own, which
    // find the coupler's and rocker's angles, both found states).
    model.condition(node, 'loop closes along x', sum(product('crank', ['Cos', 'a']), product('coupler', ['Cos', 'b'])), sum(product('rocker', ['Cos', 'c']), 'ground'),
        { crank, coupler, rocker, ground, ...angles });
    const second = lengths();
    model.condition(node, 'loop closes along y', sum(product('crank', ['Sin', 'a']), product('coupler', ['Sin', 'b'])), product('rocker', ['Sin', 'c']),
        { crank: second.crank, coupler: second.coupler, rocker: second.rocker, ...angles });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.05 } });
    return { document, a: node.stateIds.a, b: node.stateIds.b, c: node.stateIds.c };
}

// Robertson's kinetics as a DAE: a' = -k1 a + k3 b c, b' = k1 a - k3 b c - k2 b^2, and c found by the condition a + b + c = 1 (Hairer and
// Wanner's index-1 form), checked against benchmarks/chemistry/robertson/reference.json.
export function robertsonDae() {
    const rates = { k1: 0.04, k2: 3e7, k3: 1e4 };
    const model = createModel('Robertson kinetics, c algebraic');
    const reactor = model.node('Reactor', { type: 'Reaction vessel', states: [['a', 'Species A', 1, 'mol/L'], ['b', 'Species B', 0, 'mol/L'], ['c', 'Species C', 0, 'mol/L', 'found']] });
    const s = { a: state(reactor, 'a'), b: state(reactor, 'b'), c: state(reactor, 'c') };
    const k = (name, value) => parameter(name, value, '1/s');
    model.sourceTerm(reactor, 'a', sum(negate(product('k1', 'a')), product('k3', 'b', 'c')), { k1: k('A to B', rates.k1), k3: k('B + C to A + C', rates.k3), a: s.a, b: s.b, c: s.c });
    model.sourceTerm(reactor, 'b', difference(difference(product('k1', 'a'), product('k3', 'b', 'c')), product('k2', ['Power', 'b', 2])),
        { k1: k('A to B', rates.k1), k2: k('B + B to C + B', rates.k2), k3: k('B + C to A + C', rates.k3), a: s.a, b: s.b, c: s.c });
    model.condition(reactor, 'mass is kept', sum('a', 'b', 'c'), 1, { a: s.a, b: s.b, c: s.c });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.4, outputInterval: 0.4 } });
    const tolerances = { a: 1e-12, b: 1e-18, c: 1e-12 };
    for (const species of document.nodes[0].states) species.numerics = { absoluteTolerance: tolerances[species.symbol] };
    return { document, ids: [reactor.stateIds.a, reactor.stateIds.b, reactor.stateIds.c] };
}

// Fractions summing to one: p' = -p q with q the rest, q = 1 - p, so p = p0 e^-t / (1 - p0 + p0 e^-t). `as` "algebraic" (q found by the
// condition p + q = 1) or "update" (q set to 1 - p, the node settling), for the order study.
export const fractionStart = 0.9;
export const fractionExact = (t) => fractionStart * Math.exp(-t) / (1 - fractionStart + fractionStart * Math.exp(-t));

export function fractions(as) {
    const model = createModel(`Fractions summing to one, the rest ${as}`);
    const node = model.node('Mixture', { type: 'Mixture', states: [['p', 'Fraction', fractionStart, ''], ['q', 'Rest', 1 - fractionStart, '', as === 'algebraic' ? 'found' : 'update']] });
    model.sourceTerm(node, 'p', negate(product('p', 'q')), { p: state(node, 'p'), q: state(node, 'q') });
    if (as === 'algebraic') model.condition(node, 'fractions sum to one', sum('p', 'q'), 1, { p: state(node, 'p'), q: state(node, 'q') });
    else model.sourceTerm(node, 'q', difference(1, 'p'), { p: state(node, 'p') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    if (as !== 'algebraic') {
        document.nodes[0].sourceTerms[1].setsValue = true;
        document.nodes[0].updates = 'settle';
    }
    return { document, p: node.stateIds.p, q: node.stateIds.q };
}

// A series RLC circuit told by relationships: a source of 1 V through R into a junction whose voltage v is algebraic (0 = (Vs - v) / R - i),
// an inductor's flux linkage (lambda' = v - q / C, i = lambda / L) and a capacitor's charge (q' = i). Exactly, from rest:
// q = C Vs (1 - e^-at (cos wt + a / w sin wt)), a = R / 2L, w = sqrt(1 / LC - a^2).
export const rlc = Object.freeze({ source: 1, resistance: 1, inductance: 1, capacitance: 0.25 });

export function rlcExactCharge(t) {
    const { source, resistance, inductance, capacitance } = rlc;
    const a = resistance / (2 * inductance);
    const w = Math.sqrt(1 / (inductance * capacitance) - a * a);
    return capacitance * source * (1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t)));
}

export function rlcCircuit() {
    const model = createModel('Series RLC, the junction algebraic');
    const junction = model.node('Junction', { type: 'Junction', states: [['v', 'Voltage', 0, 'V', 'algebraic']] });
    const inductor = model.node('Inductor', { type: 'Inductor', position: [3, 0, 0], states: [['flux', 'Flux linkage', 0, 'Wb']] });
    const capacitor = model.node('Capacitor', { type: 'Capacitor', position: [6, 0, 0], states: [['q', 'Charge', 0, 'coulomb']] });
    model.sourceTerm(junction, 'v', quotient(difference('source', 'v'), 'resistance'), { source: parameter('Source', rlc.source, 'V'), v: state(junction, 'v'), resistance: parameter('Resistance', rlc.resistance, 'Ω') });
    model.edge('Inductor current out of the junction', inductor, junction, 'v', negate(quotient('flux', 'inductance')), { flux: state(inductor, 'flux'), inductance: parameter('Inductance', rlc.inductance, 'H') });
    model.edge('Junction voltage across the inductor', junction, inductor, 'flux', 'v', { v: state(junction, 'v') });
    model.edge('Capacitor voltage against the inductor', capacitor, inductor, 'flux', negate(quotient('q', 'capacitance')), { q: state(capacitor, 'q'), capacitance: parameter('Capacitance', rlc.capacitance, 'F') });
    model.edge('Inductor current into the capacitor', inductor, capacitor, 'q', quotient('flux', 'inductance'), { flux: state(inductor, 'flux'), inductance: parameter('Inductance', rlc.inductance, 'H') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.01, outputInterval: 0.25 } });
    return { document, v: junction.stateIds.v, flux: inductor.stateIds.flux, q: capacitor.stateIds.q };
}
