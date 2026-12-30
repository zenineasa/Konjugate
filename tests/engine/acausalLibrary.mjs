/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The component library's acausal sections (docs/proposals/algebraicConstraints.md, stage 3, Kirchhoff on the graph): circuits and a pipe
// network built from the templates as the canvas places them (fixtures/acausalLibrary.mjs), every junction's voltage, every element's
// current and every pipe's flow and friction factor found at every instant, each element's law a condition on its node (Conditions and found
// states).
//
//   - A resistor charging a capacitor from a voltage source, Ground, two Junctions: the capacitor's voltage against 1 - e^(-t/RC), the
//     resistor's current against Ohm's law, every junction's balance within the solve's tolerance, under Euler, Runge–Kutta 4 and Rodas5P.
//   - A series RLC from the library against the exact solution.
//   - The diode clamp assembled from the library (a sine source, R1, a Diode to Ground, R2, a Capacitor) against the hand-written diode
//     clamp's independent reference (fixtures/algebraicModels.mjs): the same circuit told by templates.
//   - A current source into a resistor and a capacitor in parallel: the current source holds its current whatever the voltage.
//   - Two tanks drained through a Resistive pipe, and a Pump curve lifting through another: Darcy–Weisbach with Colebrook–White against an
//     independent solve here at every sample, the pump's curve met, the liquid's volume kept.
//
//   node tests/engine/acausalLibrary.mjs

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { createLibraryCircuit } from './fixtures/acausalLibrary.mjs';
import { diode, diodeReference } from './fixtures/algebraicModels.mjs';

const root = join(import.meta.dirname, '..', '..');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
// Each finding said as its check passes.
const lines = { push: (line) => console.log(`ok - ${line}`) };

async function samplesOf(document, configuration) {
    const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...configuration }, options);
    if (outcome.error || !outcome.result) throw new Error(String(outcome.error ?? outcome.diagnostics ?? 'no result'));
    return outcome.result;
}
const valueAt = (sample, stateId) => sample.states.find((entry) => entry.stateId === stateId).value;
const exp = (value) => value.toExponential(1);
function configurationFor(method, { step, stop, interval, relative = 1e-10, absolute = 1e-12 }) {
    if (method === 'euler') return { targetTime: stop, globalTimeStep: step, outputInterval: interval };
    if (method === 'rungeKutta4') return { targetTime: stop, globalTimeStep: step, outputInterval: interval, method };
    return { targetTime: stop, globalTimeStep: interval, outputInterval: interval, method, tolerance: { relative, absolute } };
}

// ---- A resistor charging a capacitor -------------------------------------------------------------------------------------------------
{
    const R = 1000;
    const C = 1e-6;
    const circuit = createLibraryCircuit('RC from the library');
    const ground = circuit.node('acausalGround', { position: [0, -3, 0] });
    const top = circuit.node('acausalJunction', { name: 'Junction 1', position: [0, 3, 0] });
    const middle = circuit.node('acausalJunction', { name: 'Junction 2', position: [6, 3, 0] });
    circuit.element('acausalVoltageSource', top, ground, { values: { voltage: 1 } });
    const resistor = circuit.element('acausalResistor', top, middle, { values: { resistance: R } });
    const capacitor = circuit.element('acausalCapacitor', middle, ground, { values: { capacitance: C } });
    const document = circuit.document();
    const tau = R * C;
    const bound = { euler: 2e-3, rungeKutta4: 1e-9, rodas5p: 1e-8 };
    const found = [];
    for (const method of ['euler', 'rungeKutta4', 'rodas5p']) {
        const result = await samplesOf(document, configurationFor(method, { step: method === 'euler' ? 1e-6 : 1e-5, stop: 5e-3, interval: 5e-4 }));
        let worst = 0;
        let ohm = 0;
        let balance = 0;
        for (const sample of result.samples) {
            const u = valueAt(sample, capacitor.stateIds.voltageAcross);
            worst = Math.max(worst, Math.abs(u - (1 - Math.exp(-sample.time / tau))));
            const v2 = valueAt(sample, middle.stateIds.voltage);
            const i = valueAt(sample, resistor.stateIds.current);
            ohm = Math.max(ohm, Math.abs(valueAt(sample, top.stateIds.voltage) - v2 - R * i));
            // Junction 2: the resistor's current in, the capacitor's out.
            balance = Math.max(balance, Math.abs(i - valueAt(sample, capacitor.stateIds.current)), Math.abs(valueAt(sample, ground.stateIds.voltage)), Math.abs(v2 - u));
        }
        assert.ok(worst <= bound[method], `RC under ${method}: the capacitor's voltage is ${worst} V off 1 - e^(-t/RC).`);
        assert.ok(ohm <= 1e-9 && balance <= 1e-9, `RC under ${method}: Ohm's law ${ohm} V, a balance ${balance} off.`);
        // Ten unknowns (two junctions, Ground's voltage and its found current, three found currents and the three elements' voltages
        // between their pins), which the matching orders into blocks of one: no Newton ring at all.
        assert.equal(result.constraints?.states, 10, `RC under ${method}: ${JSON.stringify(result.constraints)}`);
        assert.equal(result.constraints.largest, 1, `RC under ${method}: ${JSON.stringify(result.constraints)}`);
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`A resistor charging a capacitor from the library: the capacitor's voltage against 1 - e^(-t/RC) (${found.join(', ')}); Ohm's law and every balance within 1e-9 at every sample; its ten unknowns ordered into blocks of one.`);
}

// ---- A series RLC --------------------------------------------------------------------------------------------------------------------
{
    const values = { source: 1, resistance: 1, inductance: 1, capacitance: 0.25 };
    const circuit = createLibraryCircuit('Series RLC from the library');
    const ground = circuit.node('acausalGround');
    const junctions = [1, 2, 3].map((k) => circuit.node('acausalJunction', { name: `Junction ${k}`, position: [3 * k, 3, 0] }));
    circuit.element('acausalVoltageSource', junctions[0], ground, { values: { voltage: values.source } });
    circuit.element('acausalResistor', junctions[0], junctions[1], { values: { resistance: values.resistance } });
    const inductor = circuit.element('acausalInductor', junctions[1], junctions[2], { values: { inductance: values.inductance } });
    const capacitor = circuit.element('acausalCapacitor', junctions[2], ground, { values: { capacitance: values.capacitance } });
    const a = values.resistance / (2 * values.inductance);
    const w = Math.sqrt(1 / (values.inductance * values.capacitance) - a * a);
    const exact = (t) => values.source * (1 - Math.exp(-a * t) * (Math.cos(w * t) + (a / w) * Math.sin(w * t)));
    const found = [];
    for (const method of ['rungeKutta4', 'tsit5', 'rodas5p', 'bdf']) {
        const result = await samplesOf(circuit.document(), configurationFor(method, { step: 0.001, stop: 5, interval: 0.25 }));
        let worst = 0;
        for (const sample of result.samples) worst = Math.max(worst, Math.abs(valueAt(sample, capacitor.stateIds.voltageAcross) - exact(sample.time)));
        assert.ok(worst <= (method === 'bdf' ? 1e-6 : 1e-8), `RLC under ${method}: ${worst} V off the exact solution.`);
        const current = result.samples.map((sample) => valueAt(sample, inductor.stateIds.current) - valueAt(sample, capacitor.stateIds.current));
        assert.ok(current.every((value) => Math.abs(value) <= 1e-9), `RLC under ${method}: the inductor's and the capacitor's currents differ.`);
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`A series RLC from the library against the exact solution (${found.join(', ')}).`);
}

// ---- The diode clamp, from the library -----------------------------------------------------------------------------------------------
{
    const circuit = createLibraryCircuit('Diode clamp from the library');
    const ground = circuit.node('acausalGround');
    const source = circuit.node('acausalJunction', { name: 'Source', position: [-3, 3, 0] });
    const junction = circuit.node('acausalJunction', { name: 'Junction', position: [0, 3, 0] });
    const inner = circuit.node('acausalJunction', { name: 'Capacitor top', position: [3, 3, 0] });
    circuit.element('acausalVoltageSource', source, ground, { values: { voltage: 0, amplitude: diode.amplitude, frequency: diode.frequency } });
    circuit.element('acausalResistor', source, junction, { name: 'R1', values: { resistance: diode.sourceResistance } });
    circuit.element('acausalDiode', junction, ground, { values: { saturationCurrent: diode.saturationCurrent, thermalVoltage: diode.thermalVoltage } });
    circuit.element('acausalResistor', junction, inner, { name: 'R2', values: { resistance: diode.resistance } });
    const capacitor = circuit.element('acausalCapacitor', inner, ground, { values: { capacitance: diode.capacitance } });
    const times = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1];
    const reference = diodeReference(times);
    const found = [];
    for (const method of ['rungeKutta4', 'rodas5p']) {
        const result = await samplesOf(circuit.document(), configurationFor(method, { step: 1e-5, stop: 0.1, interval: 0.01, absolute: 1e-12 }));
        let worst = 0;
        for (const sample of result.samples) {
            const expected = reference.find((entry) => Math.abs(entry.time - sample.time) < 1e-12);
            if (expected) worst = Math.max(worst, Math.abs(valueAt(sample, capacitor.stateIds.voltageAcross) - expected.charge / diode.capacitance), Math.abs(valueAt(sample, junction.stateIds.voltage) - expected.voltage));
        }
        assert.ok(worst <= 1e-7, `The library's diode clamp under ${method}: ${worst} V off the hand-written clamp's reference.`);
        found.push(`${method} ${exp(worst)}`);
    }
    lines.push(`The diode clamp assembled from the library against the hand-written clamp's independent reference (${found.join(', ')}).`);
}

// ---- A current source ----------------------------------------------------------------------------------------------------------------
{
    const circuit = createLibraryCircuit('Current source from the library');
    const ground = circuit.node('acausalGround');
    const junction = circuit.node('acausalJunction', { position: [0, 3, 0] });
    const source = circuit.element('acausalCurrentSource', ground, junction, { values: { setCurrent: 0.002 } });
    circuit.element('acausalResistor', junction, ground, { values: { resistance: 1000 } });
    const capacitor = circuit.element('acausalCapacitor', junction, ground, { values: { capacitance: 1e-6 } });
    const result = await samplesOf(circuit.document(), configurationFor('rungeKutta4', { step: 1e-5, stop: 5e-3, interval: 5e-4 }));
    let worst = 0;
    for (const sample of result.samples) {
        assert.ok(Math.abs(valueAt(sample, source.stateIds.current) - 0.002) <= 1e-15);
        worst = Math.max(worst, Math.abs(valueAt(sample, capacitor.stateIds.voltageAcross) - 2 * (1 - Math.exp(-sample.time / 1e-3))));
    }
    assert.ok(worst <= 1e-9, `A current source into R ∥ C: ${worst} V off 2 (1 - e^(-t/RC)).`);
    lines.push(`A current source into a resistor and a capacitor in parallel: its current held, the voltage against 2 (1 - e^(-t/RC)) (${exp(worst)}).`);
}

// ---- Pipes, tanks and a pump ---------------------------------------------------------------------------------------------------------
{
    // Darcy–Weisbach with Colebrook–White solved here, independently: the flow through a pipe for a pressure drop.
    const pipe = { length: 10, diameter: 0.05, roughness: 4.5e-5, density: 1000, viscosity: 0.001 };
    const friction = (flow) => {
        const reynolds = Math.max(4 * pipe.density * Math.abs(flow) / (Math.PI * pipe.viscosity * pipe.diameter), 4000);
        let f = 0.02;
        for (let k = 0; k < 200; k += 1) f = (-2 * Math.log10(pipe.roughness / (3.7 * pipe.diameter) + 2.51 / (reynolds * Math.sqrt(f)))) ** -2;
        return f;
    };
    const drop = (flow) => 8 * friction(flow) * pipe.length * pipe.density * flow * Math.abs(flow) / (Math.PI ** 2 * pipe.diameter ** 5);
    const flowFor = (pressure) => {
        let low = 0;
        let high = 1;
        for (let k = 0; k < 200; k += 1) {
            const middle = (low + high) / 2;
            if (drop(middle) < pressure) low = middle;
            else high = middle;
        }
        return (low + high) / 2;
    };
    const network = createLibraryCircuit('Two tanks and a pump from the library');
    const upper = network.node('hydraulicTank', { name: 'Upper tank', starts: { level: 3 } });
    const lower = network.node('hydraulicTank', { name: 'Lower tank', position: [8, 0, 0], starts: { level: 1 } });
    const drain = network.element('hydraulicPipe', upper, lower);
    const discharge = network.node('hydraulicJunction', { name: 'Pump outlet', position: [4, -4, 0] });
    const pump = network.element('hydraulicPump', lower, discharge);
    const lift = network.element('hydraulicPipe', discharge, upper);
    const g = 9.81;
    const result = await samplesOf(network.document(), configurationFor('rodas5p', { step: 1, stop: 200, interval: 10, relative: 1e-9, absolute: 1e-12 }));
    let darcy = 0;
    let curve = 0;
    let volume = 0;
    for (const sample of result.samples) {
        const pressure = (node) => valueAt(sample, node.stateIds.pressure);
        const levels = [upper, lower].map((tank) => valueAt(sample, tank.stateIds.level));
        // The drain from the upper tank to the lower one, against the flow solved here for its pressure drop.
        const expected = flowFor(pressure(upper) - pressure(lower));
        darcy = Math.max(darcy, Math.abs(valueAt(sample, drain.stateIds.flow) - expected) / expected, Math.abs(valueAt(sample, drain.stateIds.frictionFactor) - friction(expected)));
        const q = valueAt(sample, pump.stateIds.flow);
        curve = Math.max(curve, Math.abs(pressure(discharge) - pressure(lower) - 1000 * g * (20 - 20000 * q * Math.abs(q))) / 1e5);
        assert.ok(Math.abs(valueAt(sample, lift.stateIds.flow) - q) <= 1e-12, 'The pump\'s flow is the lift pipe\'s.');
        volume = Math.max(volume, Math.abs(levels[0] + levels[1] - 4));
    }
    assert.ok(darcy <= 1e-6, `The drain pipe: ${darcy} off Darcy–Weisbach with Colebrook–White solved here.`);
    assert.ok(curve <= 1e-9 && volume <= 1e-8, `The pump's curve ${curve}, the volume ${volume} off.`);
    lines.push(`Two tanks, a drain pipe and a pump from the library under Rodas5P: the drain's flow and friction factor against Darcy–Weisbach with Colebrook–White solved here (${exp(darcy)}), the pump's curve (${exp(curve)} bar) and the volume (${exp(volume)} m) kept.`);
}

