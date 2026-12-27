/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes examples/papers/krustyFreeRun.kjt: the 15-cent free run of the KRUSTY reactor (Poston, Gibson, McClure and Sanchez, 2020, "Results of
// the KRUSTY Warm Critical Experiments", Nuclear Technology 206:sup1, S78–S88): the reflector raised to make the reactor 15.7 cents
// supercritical, then left alone while the power rises on a 51 s period, heats the fuel, and the fuel's expansion turns it over.
//
// Point kinetics with six delayed-neutron groups, one lumped fuel temperature, the structure the fuel heats (its clamps and the heat pipes'
// walls), and the one thermocouple that was well bonded to the fuel:
//   dP/dt   = (ρ − β)/Λ · P + Σ λ_i C_i,        ρ = β (insertion − ρ_fb(T)) with insertion and ρ_fb in dollars
//   dC_i/dt = β_i/Λ · P − λ_i C_i
//   m c_p(T) dT/dt = f P − k (T − T_amb) − G (T − T_s)
//   m_s c_p(T_s) dT_s/dt = G (T − T_s)
//   dT_tc/dt = (T − T_tc) / τ
// β and Λ: Stolte et al. 2021 (KRUSTY benchmark, MCNP6.2 with ENDF/B-VIII.0), β_eff 0.0069, Λ 5.2 µs. Group yields and decay constants:
// Keepin's six groups for fast fission of U-235. Fuel: 32.2 kg (Stolte et al.), c_p from INL/EXT-10-19373 Eq. 1 (U-10Mo, average of three
// data sets). The structure is 19% of the fuel's mass, with the fuel's c_p: the measured burst puts about 1090 kJ into the core, which would
// heat bare fuel to about 250 °C, not the 218 °C read, so about 19% more mass (clamps, heat pipe walls) heats with it. It heats from the fuel
// through a conductance G, set so that it follows the fuel in 450 s (m_s c_p(100 °C) / G), chosen from the measured thermocouple: 300–600 s
// match it, one lump with the fuel (0 s) peaks 17% above the measured power (see the guide). 94% of the fission energy is deposited in the fuel (Poston et al. 2020, system test) and about 3% more comes as decay heat
// after the first minute. Heat loss ~30 W near 200 °C (warm criticals, 30-cent run). The fuel feedback ρ_fb(T) is a quadratic in T − T_ref,
// fitted to keff against fuel temperature from our OpenMC calculation (see the guide). Run it with:
//   node scripts/generateKrustyFreeRunExample.mjs

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateEquationLatex } from '../src/equationModel.mjs';
import { encodeProjectFile } from '../src/projectFile.mjs';
import { exampleOwnership } from './exampleOwnership.mjs';

const root = join(import.meta.dirname, '..');

export const betaEff = 0.0069;
export const generationTime = 5.2e-6;
export const groupYields = [0.038, 0.213, 0.188, 0.407, 0.128, 0.026];
export const groupLambdas = [0.0127, 0.0317, 0.115, 0.311, 1.40, 3.87];
export const insertion = 0.157;
export const fuelMass = 32.2;
export const coupledMassFactor = 1.19;
export const specificHeat = [137.0, 0.0512, 1.99e-5];   // J/(kg K): c0 + c1 (T − 273.15) + c2 (T − 273.15)^2
function specificHeatAt(T) { return specificHeat[0] + specificHeat[1] * (T - 273.15) + specificHeat[2] * (T - 273.15) ** 2; }
// The structure, 19% of the fuel's mass, follows the fuel in 450 s at 100 °C: G = m_s c_p(100 °C) / 450 s.
export const structureTimeConstant = 450;
export const structureMass = fuelMass * (coupledMassFactor - 1);
export const structureConductance = structureMass * specificHeatAt(373.15) / structureTimeConstant;
export const fuelFraction = 0.968;
export const lossCoefficient = 30 / 180;
export const surroundings = 292.15;
export const thermocoupleTimeConstant = 60;
export const startPower = 0.0098;
// The fuel feedback in dollars, ρ_fb = a1 (T − T_ref) + a2 (T − T_ref)^2, zero at T_ref by its form: this form fitted, weighted by each point's
// standard deviation, by Konjugate's own fitter (the engine's fitTable, as Make a fitted version… fits a written equation) to OpenMC 0.16
// (ENDF/B-VIII.0) keff at seven fuel temperatures, 293–1200 K, with the fuel expanding from the bottom of the core. a1 ± 6.8e-5, a2 ± 8.7e-8.
// The form does not follow the points closely: it is 2.2–2.5 standard deviations too strong at 400 and 500 K (see the guide).
export const feedback = { referenceTemperature: 292.15, linear: -0.00123636, quadratic: -1.0915e-6 };

export const exampleRun = Object.freeze({
    id: 5, name: 'Free run, 34 minutes', globalTimeStep: 1, outputInterval: 1, targetTime: 2040, method: 'rodas5p',
    tolerance: { relative: 1e-8, absolute: 1e-10 }
});

// The run's asymptotic growth rate ω from the inhour equation, ρ = ω Λ + Σ β_i ω / (ω + λ_i), so the precursors start on the period.
export function inhourRate(dollars = insertion) {
    const rho = dollars * betaEff;
    let lo = 1e-7;
    let hi = 10;
    for (let k = 0; k < 200; ++k) {
        const w = Math.sqrt(lo * hi);
        const value = w * generationTime + groupYields.reduce((sum, a, i) => sum + a * betaEff * w / (w + groupLambdas[i]), 0);
        if (value > rho) hi = w; else lo = w;
    }
    return Math.sqrt(lo * hi);
}

const shared = {
    beta: 10, generation: 11, insertion: 12, mass: 13, c0: 14, c1: 15, c2: 16, ref: 17, a1: 18, a2: 19,
    yields: [20, 21, 22, 23, 24, 25], lambdas: [30, 31, 32, 33, 34, 35], structureMass: 40, conductance: 41
};

function sharedParameters() {
    const list = [
        { id: shared.beta, name: 'Effective delayed neutron fraction', symbol: 'betaEff', displaySymbol: '\\beta', value: betaEff, unit: '', mode: 'constant' },
        { id: shared.generation, name: 'Neutron generation time', symbol: 'generationTime', displaySymbol: '\\Lambda', value: generationTime, unit: 's', mode: 'constant' },
        { id: shared.insertion, name: 'Reactivity inserted (dollars)', symbol: 'insertion', displaySymbol: '\\rho_{in}', value: insertion, unit: '', mode: 'live',
            control: { minimum: 0, maximum: 0.6, step: 0.001 } },
        { id: shared.mass, name: 'Fuel mass', symbol: 'fuelMass', displaySymbol: 'm', value: fuelMass, unit: 'kg', mode: 'constant' },
        { id: shared.structureMass, name: 'Structure mass (fuel × 0.19)', symbol: 'structureMass', displaySymbol: 'm_s', value: Number(structureMass.toFixed(3)), unit: 'kg', mode: 'constant' },
        { id: shared.conductance, name: 'Fuel–structure conductance (450 s)', symbol: 'conductance', displaySymbol: 'G', value: Number(structureConductance.toPrecision(4)), unit: 'W/K', mode: 'constant' },
        { id: shared.c0, name: 'Specific heat at 0 °C', symbol: 'cpZero', displaySymbol: 'c_0', value: specificHeat[0], unit: 'J/(kg*K)', mode: 'constant' },
        { id: shared.c1, name: 'Specific heat, linear', symbol: 'cpLinear', displaySymbol: 'c_1', value: specificHeat[1], unit: 'J/(kg*K^2)', mode: 'constant' },
        { id: shared.c2, name: 'Specific heat, quadratic', symbol: 'cpQuadratic', displaySymbol: 'c_2', value: specificHeat[2], unit: 'J/(kg*K^3)', mode: 'constant' },
        { id: shared.ref, name: 'Feedback reference temperature', symbol: 'referenceTemperature', displaySymbol: 'T_{ref}', value: feedback.referenceTemperature, unit: 'K', mode: 'constant' },
        { id: shared.a1, name: 'Fuel feedback, linear (dollars per K)', symbol: 'feedbackLinear', displaySymbol: 'a_1', value: feedback.linear, unit: '1/K', mode: 'constant' },
        { id: shared.a2, name: 'Fuel feedback, quadratic (dollars per K²)', symbol: 'feedbackQuadratic', displaySymbol: 'a_2', value: feedback.quadratic, unit: '1/K^2', mode: 'constant' }
    ];
    groupYields.forEach((value, i) => list.push({ id: shared.yields[i], name: `Group ${i + 1} yield`, symbol: `yield${i + 1}`, displaySymbol: `a_{${i + 1}}`, value, unit: '', mode: 'constant' }));
    groupLambdas.forEach((value, i) => list.push({ id: shared.lambdas[i], name: `Group ${i + 1} decay constant`, symbol: `lambda${i + 1}`, displaySymbol: `\\lambda_{${i + 1}}`, value, unit: '1/s', mode: 'constant' }));
    return list;
}

const sharedById = new Map(sharedParameters().map((entry) => [entry.id, entry]));
let nextParameterId = 1000;

// A parameter of a term, linked to one of the shared ones.
function linked(sharedId) {
    const source = sharedById.get(sharedId);
    const { control, ...rest } = source;
    return { ...rest, id: nextParameterId++, sharedParameterId: sharedId };
}

function local(name, symbol, value, unit, displaySymbol) {
    return { id: nextParameterId++, name, symbol, ...(displaySymbol ? { displaySymbol } : {}), value, unit, mode: 'constant' };
}

function read(latex, bindings) {
    const result = validateEquationLatex(latex, bindings);
    if (!result.valid) throw new Error(`${latex}: ${result.errors.join(' ')}`);
    return result.mathJson;
}

function parameterBindings(parameters) {
    return parameters.map((entry) => ({ kind: 'parameter', parameterId: entry.id, symbol: entry.symbol }));
}

function ownPart(id, nodeId, state, latex, states, parameters) {
    const bindings = [...states.map((entry) => ({ kind: 'state', nodeId, stateId: entry.id, symbol: entry.symbol })), ...parameterBindings(parameters)];
    return { id, state: state.symbol, expression: latex, expressionModel: { latex, bindings, output: { stateId: state.id }, mathJson: read(latex, bindings) }, parameters };
}

function relationship(id, name, source, target, latex, parameters, color) {
    const bindings = [
        { kind: 'state', role: 'source', nodeId: source.node, stateId: source.state, symbol: source.symbol },
        { kind: 'state', role: 'target', nodeId: target.node, stateId: target.state, symbol: target.symbol },
        ...parameterBindings(parameters)
    ];
    return {
        id, name, source: { nodeId: source.node, stateId: source.state }, target: { nodeId: target.node, stateId: target.state },
        directionality: 'directed', enabled: true, equation: latex,
        equationModel: { latex, output: { role: 'target', stateId: target.state }, bindings, mathJson: read(latex, bindings) },
        parameters, appearance: { color, offset: 0 }
    };
}

const m = (symbol) => `\\mathrm{${symbol}}`;
const cpOf = (symbol) => `(${m('cpZero')}+${m('cpLinear')}\\,(${m(symbol)}-273.15)+${m('cpQuadratic')}\\,(${m(symbol)}-273.15)^2)`;

export function krustyFreeRunProject({ run = exampleRun, feedbackCurve = feedback, power = startPower } = {}) {
    nextParameterId = 1000;
    const omega = inhourRate();
    const core = 100;
    const powerState = { id: 101, name: 'Fission power', symbol: 'power', initialValue: power, unit: 'W', kind: 'rate', numerics: { absoluteTolerance: 1e-12 } };
    const precursors = groupYields.map((a, i) => ({
        id: 102 + i, name: `Precursors, group ${i + 1}`, symbol: `c${i + 1}`,
        initialValue: Number((a * betaEff * power / (generationTime * (groupLambdas[i] + omega))).toPrecision(10)), unit: 'W', kind: 'rate',
        numerics: { absoluteTolerance: 1e-9 }
    }));
    const powerParameters = [linked(shared.insertion), linked(shared.beta), linked(shared.generation), ...shared.lambdas.map(linked)];
    const powerLatex = `\\frac{(${m('insertion')}-1)\\,${m('betaEff')}\\,${m('power')}}{${m('generationTime')}}+`
        + groupLambdas.map((_, i) => `${m(`lambda${i + 1}`)}\\,${m(`c${i + 1}`)}`).join('+');
    const coreParts = [ownPart(150, core, powerState, powerLatex, [powerState, ...precursors], powerParameters)];
    precursors.forEach((state, i) => {
        const parameters = [linked(shared.yields[i]), linked(shared.beta), linked(shared.generation), linked(shared.lambdas[i])];
        const latex = `\\frac{${m(`yield${i + 1}`)}\\,${m('betaEff')}\\,${m('power')}}{${m('generationTime')}}-${m(`lambda${i + 1}`)}\\,${m(`c${i + 1}`)}`;
        coreParts.push(ownPart(151 + i, core, state, latex, [powerState, state], parameters));
    });

    const fuel = 200;
    const fuelState = { id: 201, name: 'Fuel temperature', symbol: 'temperature', initialValue: surroundings, unit: 'K', kind: 'rate' };
    const lossParameters = [local('Heat loss coefficient', 'lossCoefficient', Number(lossCoefficient.toFixed(6)), 'W/K', 'k'),
        local('Surroundings temperature', 'surroundings', surroundings, 'K', 'T_{amb}'), linked(shared.mass), linked(shared.c0), linked(shared.c1), linked(shared.c2)];
    const lossLatex = `-\\frac{${m('lossCoefficient')}\\,(${m('temperature')}-${m('surroundings')})}{${m('fuelMass')}\\,${cpOf('temperature')}}`;

    const sensor = 300;
    const sensorState = { id: 301, name: 'Reading', symbol: 'reading', initialValue: surroundings, unit: 'K', kind: 'rate' };

    const feedbackParameters = [linked(shared.a1), linked(shared.a2), linked(shared.ref), linked(shared.beta), linked(shared.generation)];
    for (const entry of feedbackParameters) {
        if (entry.symbol === 'feedbackLinear') entry.value = feedbackCurve.linear;
        if (entry.symbol === 'feedbackQuadratic') entry.value = feedbackCurve.quadratic;
        if (entry.symbol === 'referenceTemperature') entry.value = feedbackCurve.referenceTemperature;
    }
    const dT = `(${m('sourceTemperature')}-${m('referenceTemperature')})`;
    const feedbackLatex = `\\frac{(${m('feedbackLinear')}\\,${dT}+${m('feedbackQuadratic')}\\,${dT}^2)\\,${m('betaEff')}\\,${m('targetPower')}}{${m('generationTime')}}`;
    const heatingParameters = [local('Share of the power heating the fuel', 'fuelFraction', fuelFraction, '', 'f'), linked(shared.mass), linked(shared.c0), linked(shared.c1), linked(shared.c2)];
    const heatingLatex = `\\frac{${m('fuelFraction')}\\,${m('sourcePower')}}{${m('fuelMass')}\\,${cpOf('targetTemperature')}}`;
    const contactParameters = [local('Thermocouple time constant', 'timeConstant', thermocoupleTimeConstant, 's', '\\tau')];
    const structure = 600;
    const structureState = { id: 601, name: 'Structure temperature', symbol: 'temperature', initialValue: surroundings, unit: 'K', kind: 'rate' };
    const intoStructureParameters = [linked(shared.conductance), linked(shared.structureMass), linked(shared.c0), linked(shared.c1), linked(shared.c2)];
    const intoStructureLatex = `\\frac{${m('conductance')}\\,(${m('sourceTemperature')}-${m('targetTemperature')})}{${m('structureMass')}\\,${cpOf('targetTemperature')}}`;
    const outOfFuelParameters = [linked(shared.conductance), linked(shared.mass), linked(shared.c0), linked(shared.c1), linked(shared.c2)];
    const outOfFuelLatex = `\\frac{${m('conductance')}\\,(${m('sourceTemperature')}-${m('targetTemperature')})}{${m('fuelMass')}\\,${cpOf('targetTemperature')}}`;
    const contactLatex = `\\frac{${m('sourceTemperature')}-${m('targetTemperature')}}{${m('timeConstant')}}`;

    const sharedList = sharedParameters();
    for (const entry of sharedList) {
        if (entry.id === shared.a1) entry.value = feedbackCurve.linear;
        if (entry.id === shared.a2) entry.value = feedbackCurve.quadratic;
        if (entry.id === shared.ref) entry.value = feedbackCurve.referenceTemperature;
    }

    return {
        format: 'konjugate', version: 1, ownership: exampleOwnership('KRUSTY Free Run'), metadata: { units: 'SI' },
        // A reactor made supercritical grows on purpose: its power rises on the period the inhour equation gives, until feedback turns it.
        intendedGrowth: { reason: 'The reactor is made supercritical on purpose: its power rises on a 51 s period until the heated fuel expands and turns it over.', rate: Number(omega.toPrecision(6)) },
        sharedParameters: sharedList,
        runConfigurations: [{ ...run, tolerance: { ...run.tolerance } }],
        activeRunConfigurationId: run.id,
        nodes: [
            { id: core, name: 'Core neutronics', type: 'Point kinetics', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [-12, 0, 0],
                states: [powerState, ...precursors], sourceTerms: coreParts, appearance: { type: 'primitive', shape: 'cylinder', color: '#8064a2' } },
            { id: fuel, name: 'Fuel', type: 'Lumped thermal mass', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 0],
                states: [fuelState], sourceTerms: [ownPart(250, fuel, fuelState, lossLatex, [fuelState], lossParameters)],
                appearance: { type: 'primitive', shape: 'cylinder', color: '#c16f55' } },
            { id: sensor, name: 'Thermocouple', type: 'Sensor', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [12, 0, 0],
                states: [sensorState], sourceTerms: [], appearance: { type: 'primitive', shape: 'sphere', color: '#4f81bd' } },
            { id: structure, name: 'Structure', type: 'Lumped thermal mass', enabled: true, numerics: { substepsPerGlobalStep: 1 }, position: [0, 0, 9],
                states: [structureState], sourceTerms: [], appearance: { type: 'primitive', shape: 'box', color: '#8c8c8c' } }
        ],
        edges: [
            relationship(400, 'Temperature feedback', { node: fuel, state: 201, symbol: 'sourceTemperature' }, { node: core, state: 101, symbol: 'targetPower' },
                feedbackLatex, feedbackParameters, '#c0504d'),
            relationship(410, 'Fission heating', { node: core, state: 101, symbol: 'sourcePower' }, { node: fuel, state: 201, symbol: 'targetTemperature' },
                heatingLatex, heatingParameters, '#d98b54'),
            relationship(420, 'Thermocouple contact', { node: fuel, state: 201, symbol: 'sourceTemperature' }, { node: sensor, state: 301, symbol: 'targetTemperature' },
                contactLatex, contactParameters, '#73b9c2'),
            relationship(430, 'Heat into the structure', { node: fuel, state: 201, symbol: 'sourceTemperature' }, { node: structure, state: 601, symbol: 'targetTemperature' },
                intoStructureLatex, intoStructureParameters, '#a6a6a6'),
            relationship(431, 'Heat out of the fuel', { node: structure, state: 601, symbol: 'sourceTemperature' }, { node: fuel, state: 201, symbol: 'targetTemperature' },
                outOfFuelLatex, outOfFuelParameters, '#a6a6a6')
        ]
    };
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
    const path = join(root, 'examples', 'papers', 'krustyFreeRun.kjt');
    await writeFile(path, await encodeProjectFile(`${JSON.stringify(krustyFreeRunProject(), null, 4)}\n`));
    console.log(`Wrote ${path}.`);
}
