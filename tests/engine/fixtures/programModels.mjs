/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models with programs in the current format (version 2 of the program SDK), shared by code export's check (programExportFidelity.mjs)
// and FMU export's (fmiExportFidelity.mjs): conduction written as a program; the digital PID example (a node's program with a clock, a
// random sensor and an Update); a thermostat that latches (memory advanced after every substep); a two-way relationship whose program
// remembers and sets itself up in initialize(); a decay whose program refuses a negative amount; and the whole-model methods each is
// checked under.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..', '..');
export const example = (name) => readFile(join(root, 'examples', 'providers', name), 'utf8');
export const document = (kind, source, roomUnit, roomInitial) => ({
    format: 'konjugate', version: 1, metadata: { projectName: 'Conduction' },
    nodes: [
        { id: 1, name: 'Wall', states: [{ id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 310, unit: 'K' }], sourceTerms: [] },
        { id: 2, name: 'Room', states: [{ id: 21, name: 'Temperature', symbol: 'temperature', initialValue: roomInitial, unit: roomUnit }], sourceTerms: [] }
    ],
    edges: [{
        id: 31, name: 'Conduction', source: { nodeId: 1, stateId: 11 }, target: { nodeId: 2, stateId: 21 }, directionality: 'directed', equation: '',
        parameters: [{ id: 41, name: 'Conductance', symbol: 'conductance', value: 4, unit: 'W/K', mode: 'constant' }, { id: 42, name: 'Capacity', symbol: 'capacity', value: 2, unit: 'J/K', mode: 'constant' }],
        implementation: {
            kind, providerApiVersion: 2, source,
            bindings: [
                { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 },
                { key: 'conductance', kind: 'parameter', parameterId: 41 }, { key: 'capacity', kind: 'parameter', parameterId: 42 }
            ],
            output: { role: 'target', key: 'warming', stateId: 21 }
        }
    }],
    exportDefaultTargetTime: 4,
    runConfigurations: [{ id: 900, globalTimeStep: 0.01, outputInterval: 0.1 }],
    activeRunConfigurationId: 900
});

export const pidCpp = await example('pidController.cpp');
export const pid = (kind, source) => {
    const shared = [['setpoint', 293.15, 'K'], ['kp', 50, 'W/K'], ['ki', 5, 'W/(K*s)'], ['kd', 1, 'W*s/K'], ['maxPower', 2000, 'W'], ['sensorNoise', 0.1, 'K']]
        .map(([symbol, value, unit], index) => ({ id: 500 + index, name: symbol, symbol, value, unit, mode: 'constant' }));
    return {
        format: 'konjugate', version: 1, metadata: { projectName: 'Heated room' }, sharedParameters: shared,
        nodes: [{
            id: 1, name: 'Heater', updates: 'settle',
            states: [
                { id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 285, unit: 'K', kind: 'rate' },
                { id: 12, name: 'Power', symbol: 'power', initialValue: 0, unit: 'W', kind: 'update' }
            ],
            sourceTerms: [{
                id: 101, state: 'temperature', expression: '(power - 50 (temperature - 280)) / 1000',
                expressionModel: {
                    latex: '', output: { stateId: 11 },
                    mathJson: ['Divide', ['Add', 'power', ['Negate', ['Multiply', 50, ['Add', 'temperature', -280]]]], 1000],
                    bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'temperature' }, { kind: 'state', nodeId: 1, stateId: 12, symbol: 'power' }]
                }
            }],
            implementation: {
                kind, providerApiVersion: 2, source,
                bindings: [{ key: 'measurement', kind: 'state', nodeId: 1, stateId: 11 }, ...shared.map((parameter) => ({ key: parameter.symbol, kind: 'parameter', sharedParameterId: parameter.id }))],
                outputs: [{ key: 'power', stateId: 12 }]
            }
        }],
        edges: [],
        exportDefaultTargetTime: 3,
        runConfigurations: [{ id: 900, globalTimeStep: 0.005, outputInterval: 0.05 }],
        activeRunConfigurationId: 900
    };
};

const thermostat = {
    python: `from konjugate.v2 import Input, Memory, Node, Output


class Thermostat(Node):
    temperature = Input("degC")
    heater = Output("W")
    on = Memory(False)

    def evaluate(self, t, x):
        return self.outputs(heater=2000.0 if x.on else 0.0)

    def advance(self, step, x, m):
        if x.temperature < 19.5:
            m.on = True
        elif x.temperature > 20.5:
            m.on = False
`,
    cpp: `#include <konjugate/sdk/v2/program.hpp>

#include <memory>

namespace k = konjugate::sdk::v2;

class Thermostat final : public k::Node {
public:
    k::Input temperature{this, "temperature", "degC"};
    k::Output heater{this, "heater", "W"};
    k::Memory<bool> on{this, "on", false};

    void evaluate(double, const k::Inputs& x, k::Outputs& y) const override { y[heater] = x[on] ? 2000.0 : 0.0; }
    void advance(const k::Step&, const k::Inputs& x, k::MemoryWriter& m) const override {
        if (x[temperature] < 19.5) m[on] = true;
        else if (x[temperature] > 20.5) m[on] = false;
    }
};

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Thermostat>(); }
`
};
export const latched = (kind) => ({
    format: 'konjugate', version: 1, metadata: { projectName: 'Thermostat' },
    nodes: [{
        id: 1, name: 'Room', updates: 'settle', numerics: { substepsPerGlobalStep: 2 },
        states: [
            { id: 11, name: 'Temperature', symbol: 'temperature', initialValue: 15, unit: 'degC', kind: 'rate' },
            { id: 12, name: 'Heat', symbol: 'heat', initialValue: 0, unit: 'W', kind: 'update' }
        ],
        sourceTerms: [{
            id: 101, state: 'temperature', expression: '(heat - 100 (temperature - 10)) / 1000',
            expressionModel: {
                latex: '', output: { stateId: 11 },
                mathJson: ['Divide', ['Add', 'heat', ['Negate', ['Multiply', 100, ['Add', 'temperature', -10]]]], 1000],
                bindings: [{ kind: 'state', nodeId: 1, stateId: 11, symbol: 'temperature' }, { kind: 'state', nodeId: 1, stateId: 12, symbol: 'heat' }]
            }
        }],
        implementation: { kind, providerApiVersion: 2, source: thermostat[kind], bindings: [{ key: 'temperature', kind: 'state', nodeId: 1, stateId: 11 }], outputs: [{ key: 'heater', stateId: 12 }] }
    }],
    edges: [],
    exportDefaultTargetTime: 120,
    runConfigurations: [{ id: 900, globalTimeStep: 0.5, outputInterval: 0.5 }],
    activeRunConfigurationId: 900
});

// A conduction that fouls as heat passes: its conductance, set up in initialize() from a constant, falls with the heat it has passed,
// which it remembers; both ends of a two-way relationship, one program.
const fouling = {
    python: `from konjugate.v2 import Constant, Input, Memory, Output, Relationship


class Fouling(Relationship):
    hot = Input("K")
    cold = Input("K")
    clean = Constant("W/K")
    warming = Output("K/s")
    passed = Memory(0.0)

    def initialize(self, setup, m):
        self.conductance = setup.clean / 2.0
        m.passed = 1.0

    def evaluate(self, t, x):
        return self.conductance * (x.hot - x.cold) / (1.0 + 0.01 * x.passed)

    def advance(self, step, x, m):
        m.passed = x.passed + step.size * abs(x.hot - x.cold)
`,
    cpp: `#include <konjugate/sdk/v2/program.hpp>

#include <cmath>
#include <memory>

namespace k = konjugate::sdk::v2;

class Fouling final : public k::Relationship {
public:
    k::Input hot{this, "hot", "K"};
    k::Input cold{this, "cold", "K"};
    k::Constant clean{this, "clean", "W/K"};
    k::Output warming{this, "warming", "K/s"};
    k::Memory<double> passed{this, "passed", 0.0};

    void initialize(const k::Setup& setup, k::MemoryWriter& m) override {
        conductance = setup[clean] / 2.0;
        m[passed] = 1.0;
    }
    double evaluate(double, const k::Inputs& x) const override { return conductance * (x[hot] - x[cold]) / (1.0 + 0.01 * x[passed]); }
    void advance(const k::Step& step, const k::Inputs& x, k::MemoryWriter& m) const override {
        m[passed] = x[passed] + step.size * std::abs(x[hot] - x[cold]);
    }

private:
    double conductance = 0;
};

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Fouling>(); }
`
};
export const fouled = (kind) => {
    const model = document(kind, fouling[kind], 'K', 295);
    const edge = model.edges[0];
    edge.directionality = 'bidirectional';
    edge.parameters = [{ id: 43, name: 'Clean', symbol: 'clean', value: 8, unit: 'W/K', mode: 'constant' }];
    edge.implementation.bindings = [
        { key: 'hot', kind: 'state', nodeId: 1, stateId: 11 }, { key: 'cold', kind: 'state', nodeId: 2, stateId: 21 }, { key: 'clean', kind: 'parameter', parameterId: 43 }
    ];
    model.nodes[1].numerics = { substepsPerGlobalStep: 3 };
    return model;
};

export const methods = [
    { method: 'rungeKutta4', stepsPerGlobalStep: 2 },
    { method: 'dormandPrince54', tolerance: { relative: 1e-6, absolute: 1e-9 } },
    { method: 'tsit5', tolerance: { relative: 1e-6, absolute: 1e-9 } },
    { method: 'rodas4', tolerance: { relative: 1e-6, absolute: 1e-9 } },
    { method: 'rodas5p', tolerance: { relative: 1e-6, absolute: 1e-9 } },
    { method: 'bdf', tolerance: { relative: 1e-6, absolute: 1e-9 } }
];

// A fast decay whose program refuses a negative amount: Adaptive overshoots below zero at a large stage, is refused, and tries smaller.
const refusing = {
    python: `from konjugate.v2 import Input, OutOfDomain, Output, Relationship


class Decay(Relationship):
    amount = Input()
    rate = Output()

    def evaluate(self, t, x):
        if x.amount < 0:
            raise OutOfDomain(f"an amount of {x.amount:.3g} cannot decay")
        return -50.0 * x.amount
`,
    cpp: `#include <konjugate/sdk/v2/program.hpp>

#include <memory>
#include <string>

namespace k = konjugate::sdk::v2;

class Decay final : public k::Relationship {
public:
    k::Input amount{this, "amount"};
    k::Output rate{this, "rate"};

    double evaluate(double, const k::Inputs& x) const override {
        if (x[amount] < 0) throw k::OutOfDomain("an amount of " + std::to_string(x[amount]) + " cannot decay");
        return -50.0 * x[amount];
    }
};

std::unique_ptr<k::Program> createProgram() { return std::make_unique<Decay>(); }
`
};
export const decaying = (kind) => ({
    format: 'konjugate', version: 1, metadata: { projectName: 'Decay' },
    nodes: [{
        id: 1, name: 'Store', states: [{ id: 11, name: 'Amount', symbol: 'amount', initialValue: 1, unit: '' }],
        sourceTerms: [{ id: 101, state: 'amount', expression: '', implementation: {
            kind, providerApiVersion: 2, source: refusing[kind], bindings: [{ key: 'amount', kind: 'state', nodeId: 1, stateId: 11 }], output: { key: 'rate', stateId: 11 }
        } }]
    }],
    edges: [],
    exportDefaultTargetTime: 0.5,
    runConfigurations: [{ id: 900, globalTimeStep: 0.1, outputInterval: 0.1, method: 'dormandPrince54', tolerance: { relative: 1e-8, absolute: 1e-12 } }],
    activeRunConfigurationId: 900
});
