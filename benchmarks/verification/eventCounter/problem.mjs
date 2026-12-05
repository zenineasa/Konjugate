/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Counters and relays written with resets (docs/proposals/resetAtEvent.md, Verification).
//
// An integrate-and-fire neuron: dV/dt = (I - V) / τ, and when V > θ, V⁺ = 0 and n⁺ = n + 1 (two resets on one condition). With τ = 10 ms,
// I = 1.5 and θ = 1 its period is exactly T = τ ln(I / (I - θ)) = 10.986 ms: spike k at k T, and n(t) = ⌊t / T⌋ at every sample, about
// nine spikes to a global step of 0.1 s, every one counted at its instant (an Update counting crossings would count one a step).
//
// A relay with hysteresis: dT/dt = (Ta + P R on - T) / τ with Ta = 15 and P R = 10, on⁺ = 1 when T < 19.5 and on⁺ = 0 when T > 20.5. From
// 20.5 with the heater off it falls to 19.5 in τ ln(5.5 / 4.5) = τ ln(11/9), and rises back in the same time: it switches every τ ln(11/9),
// alternately on and off.

import { join } from 'node:path';
import { createModel, difference, parameter, product, quotient, state, sum } from '../../lib/project.mjs';
import { createChecks, engineRun, methodName, resultRow } from '../../lib/study.mjs';

export const directory = import.meta.dirname;
export const neuronConstants = Object.freeze({ tau: 0.01, current: 1.5, threshold: 1 });
export const relayConstants = Object.freeze({ tau: 100, ambient: 15, heating: 10, low: 19.5, high: 20.5, start: 20.5 });
const paths = { neuron: join(directory, 'eventCounter.kjt'), relay: join(directory, 'hysteresisRelay.kjt') };
const run = { name: 'Benchmark', globalTimeStep: 0.1, outputInterval: 0.1 };

function neuron() {
    const model = createModel('Benchmark: an integrate-and-fire neuron counting its spikes');
    const cell = model.node('Neuron', { type: 'Integrate and fire', states: [['potential', 'Potential', 0, ''], ['spikes', 'Spikes', 0, '']] });
    model.sourceTerm(cell, 'potential', quotient(difference('current', 'potential'), 'tau'), {
        current: parameter('Input', neuronConstants.current, ''), potential: state(cell, 'potential'), tau: parameter('Time constant', neuronConstants.tau, 's')
    });
    model.reset(cell, 'potential', ['Greater', 'potential', 'threshold'], 0, { potential: state(cell, 'potential'), threshold: parameter('Threshold', neuronConstants.threshold, '') });
    model.reset(cell, 'spikes', ['Greater', 'potential', 'threshold'], sum('spikes', 1), {
        potential: state(cell, 'potential'), spikes: state(cell, 'spikes'), threshold: parameter('Threshold', neuronConstants.threshold, '')
    });
    return { document: model.document({ runConfiguration: run }), ids: cell.stateIds };
}

function relay() {
    const model = createModel('Benchmark: a thermostat relay with hysteresis');
    const room = model.node('Room', { type: 'Thermal mass', states: [['temperature', 'Temperature', relayConstants.start, '°C'], ['on', 'Heater on', 0, '']] });
    model.sourceTerm(room, 'temperature', quotient(difference(sum('ambient', product('heating', 'on')), 'temperature'), 'tau'), {
        ambient: parameter('Ambient', relayConstants.ambient, '°C'), heating: parameter('Heating', relayConstants.heating, 'K'), on: state(room, 'on'),
        temperature: state(room, 'temperature'), tau: parameter('Time constant', relayConstants.tau, 's')
    });
    model.reset(room, 'on', ['Less', 'temperature', 'low'], 1, { temperature: state(room, 'temperature'), low: parameter('Switch on below', relayConstants.low, '°C') });
    model.reset(room, 'on', ['Greater', 'temperature', 'high'], 0, { temperature: state(room, 'temperature'), high: parameter('Switch off above', relayConstants.high, '°C') });
    return { document: model.document({ runConfiguration: { ...run, globalTimeStep: 1, outputInterval: 1 } }), ids: room.stateIds };
}

export const models = { eventCounter: () => neuron().document, hysteresisRelay: () => relay().document };

const key = (variant) => {
    const name = variant.method ?? variant.integration ?? 'explicit';
    return `${name[0].toUpperCase()}${name.slice(1)}`;
};

export async function evaluate({ engine, config }) {
    const { add, checks } = createChecks(config.thresholds);
    const rows = [];
    const { tau, current, threshold } = neuronConstants;
    const period = tau * Math.log(current / (current - threshold));
    const { ids } = neuron();
    for (const variant of config.methods) {
        const neuronRun = engineRun(config.neuron);
        const result = await engine.run(paths.neuron, variant, neuronRun);
        const spikes = result.values.get(ids.spikes);
        const miscounted = result.times.filter((time, index) => spikes[index] !== Math.floor(time / period + 1e-9)).length;
        const fired = (result.integration?.eventList ?? []).filter((event) => event.resetId !== undefined && event.stateId === ids.spikes);
        const spikeError = Math.max(...fired.map((event, index) => Math.abs(event.time - (index + 1) * period)));
        rows.push(resultRow({ caseName: 'Event counter: spikes', model: 'eventCounter', variant, run: neuronRun, work: result.work, unit: 's',
            note: `${fired.length} spikes counted, period ${period.toFixed(9)} s; largest spike-time error ${spikeError.toExponential(2)} s; ${miscounted} samples miscounted` }));
        add(`miscounted${key(variant)}`, miscounted, `Samples whose count is not ⌊t / T⌋, ${methodName(variant)}`);
        add(`spikeTimeError${key(variant)}`, spikeError, `Largest error in a spike's instant against k T (s), ${methodName(variant)}`);
    }
    const { tau: relayTau } = relayConstants;
    const switchPeriod = relayTau * Math.log(11 / 9);
    const relayIds = relay().ids;
    for (const variant of config.methods) {
        const relayRun = engineRun(config.relay);
        const result = await engine.run(paths.relay, variant, relayRun);
        const switches = (result.integration?.eventList ?? []).filter((event) => event.resetId !== undefined && event.stateId === relayIds.on);
        const periodError = Math.max(...switches.map((event, index) => Math.abs(event.time - (index + 1) * switchPeriod) / switchPeriod));
        const alternates = switches.every((event, index) => event.after === (index % 2 === 0 ? 1 : 0));
        rows.push(resultRow({ caseName: 'Hysteresis relay: switches', model: 'hysteresisRelay', variant, run: relayRun, work: result.work, unit: 's',
            note: `${switches.length} switches, every ${switchPeriod.toFixed(6)} s; largest relative error ${periodError.toExponential(2)}; alternating ${alternates}` }));
        add(`relaySwitchError${key(variant)}`, periodError, `Largest error of a switch's instant against k τ ln(11/9), relative to the period, ${methodName(variant)}`);
        add(`relayAlternates${key(variant)}`, alternates ? 1 : 0, `The relay switches on and off in turn, ${methodName(variant)}`);
    }
    return { rows, checks, plots: [], notes: [`The neuron's period is τ ln(I / (I − θ)) = ${(period * 1e3).toFixed(6)} ms; the relay switches every τ ln(11/9) = ${switchPeriod.toFixed(6)} s.`] };
}
