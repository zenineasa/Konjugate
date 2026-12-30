/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Models with events, programs and a relationship array beside algebraic states, for tests/engine/constraintExport.mjs (section 5).

import { createModel, difference, product, state, sum, time } from '../../../../benchmarks/lib/project.mjs';
import { packRelationshipArrays, storeAsRelationshipArray } from '../../../../src/relationshipArrays.mjs';
import { diodeClamp } from '../algebraicModels.mjs';

// The diode clamp with the diode a switch: above 0.6 V it conducts as 10 Ω (a condition in the junction's own part, latched while the
// method steps, its crossing located); with `reset`, the capacitor emptied once t > 0.01234 s (a reset on the time, between the steps).
export function switchedDiode({ reset = false } = {}) {
    const made = diodeClamp({ name: reset ? 'Switched diode with a reset' : 'Switched diode' });
    const junction = made.document.nodes.find((node) => node.id === made.junction);
    const own = junction.sourceTerms[0];
    own.expressionModel.mathJson = ['Add', own.expressionModel.mathJson[1], ['Negate', ['Which', ['Greater', 'voltage', 0.6], ['Divide', ['Add', 'voltage', -0.6], 10], 'True', 0]]];
    if (reset) {
        const capacitor = made.document.nodes.find((node) => node.id === made.capacitor);
        capacitor.resets = [{ id: 9001, state: 'charge', stateId: made.charge, when: { latex: 't > 0.01234', mathJson: ['Greater', 't', 0.01234] }, value: { latex: '0', mathJson: 0 }, bindings: [{ kind: 'time', symbol: 't' }] }];
        made.document.requires = [...new Set([...(made.document.requires ?? []), 'resets'])];
    }
    return made;
}

// 0 = (x > 0.53 ? 10 : 1) - y with x' = 1: x put back to 0 once it passes 1.13, and z counting up while y < 5. Each put-back flips the
// condition, the found y jumps, and the jump fires the second reset: resets chained through a found state.
export function chainedResets() {
    const model = createModel('Chained resets');
    const node = model.node('Node', { states: [['x', 'X', 0, ''], ['y', 'Y', 0, '', 'algebraic'], ['z', 'Z', 0, '']] });
    model.sourceTerm(node, 'x', 1, {});
    model.sourceTerm(node, 'y', difference(['Which', ['Greater', 'x', 0.53], 10, 'True', 1], 'y'), { x: state(node, 'x'), y: state(node, 'y') });
    model.reset(node, 'x', ['Greater', 'x', 1.13], 0, { x: state(node, 'x') });
    model.reset(node, 'z', ['Less', 'y', 5], ['Add', 'z', 1], { y: state(node, 'y'), z: state(node, 'z') });
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.05, outputInterval: 0.25 } }) };
}

const diodeCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <cmath>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Diode final : public k::Node {
public:
    k::Input voltage{this, "voltage", "V"};
    k::Output current{this, "current", "A"};
    void evaluate(double t, const k::Inputs& x, k::Outputs& y) const override { static_cast<void>(t); y[current] = -1e-14 * (std::exp(x[voltage] / 0.025852) - 1.0); }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Diode>(); }
`;
const diodePython = `import math
from konjugate.v2 import Input, Node, Output


class Diode(Node):
    voltage = Input("V")
    current = Output("A")

    def evaluate(self, t, x):
        return self.outputs(current=-1e-14 * (math.exp(x.voltage / 0.025852) - 1))
`;

// The diode clamp with the diode a node program on the junction (`kind` cpp or python): its output onto the algebraic voltage is a part of
// the junction's residual, differenced by the solve.
export function diodeNodeProgram(kind) {
    const made = diodeClamp({ name: 'Diode as a program' });
    const junction = made.document.nodes.find((node) => node.id === made.junction);
    const own = junction.sourceTerms[0];
    own.expressionModel.mathJson = own.expressionModel.mathJson[1];
    junction.implementation = { kind, providerApiVersion: 2, source: kind === 'cpp' ? diodeCpp : diodePython,
        bindings: [{ key: 'voltage', kind: 'state', nodeId: made.junction, stateId: made.voltage }], outputs: [{ key: 'current', stateId: made.voltage }] };
    return made;
}

const resistorCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Resistor final : public k::Relationship {
public:
    k::Input sourceVoltage{this, "sourceVoltage"};
    k::Input targetCharge{this, "targetCharge"};
    k::Output current{this, "current"};
    double evaluate(double t, const k::Inputs& x) const override { static_cast<void>(t); return (x[sourceVoltage] - x[targetCharge] / 1e-5) / 1000.0; }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Resistor>(); }
`;
const resistorPython = `from konjugate.v2 import Input, Output, Relationship


class Resistor(Relationship):
    source_voltage = Input(name="sourceVoltage")
    target_charge = Input(name="targetCharge")
    current = Output()

    def evaluate(self, t, x):
        return (x.source_voltage - x.target_charge / 1e-5) / 1000.0
`;

// The diode clamp with its resistor a two-way relationship's program (`kind` cpp or python): the capacitor's rate and, negated, a part of
// the junction's residual.
export function resistorProgram(kind) {
    const made = diodeClamp({ name: 'Resistor as a program' });
    const edge = made.document.edges.find((item) => item.name === 'Resistor');
    edge.implementation = { kind, providerApiVersion: 2, source: kind === 'cpp' ? resistorCpp : resistorPython,
        bindings: [{ key: 'sourceVoltage', kind: 'state', nodeId: made.junction, stateId: made.voltage }, { key: 'targetCharge', kind: 'state', nodeId: made.capacitor, stateId: made.charge }],
        output: { role: 'target', key: 'current', stateId: made.charge } };
    return made;
}

const sourceCpp = `#include <konjugate/sdk/v2/program.hpp>
#include <cmath>
#include <memory>
namespace k = konjugate::sdk::v2;
namespace {
class Source final : public k::Relationship {
public:
    k::Input voltage{this, "voltage", "V"};
    k::Output current{this, "current"};
    double evaluate(double t, const k::Inputs& x) const override { return (5.0 * std::sin(6.283185307179586 * 50.0 * t) - x[voltage]) / 1000.0; }
};
}
std::unique_ptr<k::Program> createProgram() { return std::make_unique<Source>(); }
`;
const sourcePython = `import math
from konjugate.v2 import Input, Output, Relationship


class Source(Relationship):
    voltage = Input("V")
    current = Output()

    def evaluate(self, t, x):
        return (5.0 * math.sin(6.283185307179586 * 50.0 * t) - x.voltage) / 1000.0
`;

// The diode clamp with the source's current (A sin(2 pi f t) - V) / R1 a program of the junction's own (`kind` cpp or python), its first
// part, before the diode's equation and the resistor's: a program's part ahead of equations' in one residual, which the engine gives back
// after them (evaluateContributionTasksInto) and pairs by its number.
export function sourceProgram(kind) {
    const made = diodeClamp({ name: 'Source as a program' });
    const junction = made.document.nodes.find((node) => node.id === made.junction);
    const own = junction.sourceTerms[0];
    own.expressionModel.mathJson = own.expressionModel.mathJson[2];
    junction.sourceTerms.unshift({ id: 7001, state: 'voltage', parameters: [], implementation: { kind, providerApiVersion: 2, source: kind === 'cpp' ? sourceCpp : sourcePython,
        bindings: [{ key: 'voltage', kind: 'state', nodeId: made.junction, stateId: made.voltage }], output: { key: 'current', stateId: made.voltage } } });
    return made;
}

// x' = -z x with 0 = 2 + x / 10 - e^z, z starting at -10: the start's first full Newton step reaches z near 2e4, where e^z overflows (an
// infinity in C++, math.exp raising in Python), and the line search halves it, as the engine's does.
export function overflowingStart() {
    const model = createModel('Overflowing start');
    const node = model.node('Node', { states: [['x', 'X', 1, ''], ['z', 'Z', -10, '', 'algebraic']] });
    model.sourceTerm(node, 'x', ['Negate', product('z', 'x')], { z: state(node, 'z'), x: state(node, 'x') });
    model.sourceTerm(node, 'z', difference(sum(2, product(0.1, 'x')), ['Exp', 'z']), { x: state(node, 'x'), z: state(node, 'z') });
    return { document: model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } }) };
}

// Five junctions in a row linked by a relationship array held packed (two-way, each link a part of both ends' residuals), the first pulled
// towards 1 + sin(t) V, the last towards 0 V through a cubic, a lamp's brightness integrating the second junction.
export function junctionRow() {
    const model = createModel('Junction row');
    const junctions = [1, 2, 3, 4, 5].map((place) => model.node(`Junction ${place}`, { states: [['v', 'Voltage', 0, 'V', 'algebraic']] }));
    const lamp = model.node('Lamp', { states: [['b', 'Brightness', 0, '', 'rate']] });
    model.sourceTerm(junctions[0], 'v', difference(sum(1, ['Sin', 't']), 'v'), { v: state(junctions[0], 'v'), t: time });
    model.sourceTerm(junctions[4], 'v', ['Negate', sum('v', product(0.5, 'v', 'v', 'v'))], { v: state(junctions[4], 'v') });
    for (let place = 0; place < 4; ++place) {
        const [from, to] = [junctions[place], junctions[place + 1]];
        model.edge(`Link ${place + 1}–${place + 2}`, from, to, 'v', difference('a', 'b'), { a: state(from, 'v'), b: state(to, 'v') }, { twoWay: true });
    }
    model.edge('Glow', junctions[1], lamp, 'b', 'w', { w: state(junctions[1], 'v') });
    const document = model.document({ runConfiguration: { name: 'Run', globalTimeStep: 0.1, outputInterval: 0.1 } });
    const links = document.edges.filter((edge) => edge.name.startsWith('Link')).map((edge) => edge.id);
    return { document: packRelationshipArrays(storeAsRelationshipArray(document, links, { id: 9000, name: 'Link' }).document) };
}
