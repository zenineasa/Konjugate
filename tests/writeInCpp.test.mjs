/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Write it in C++ (src/writeInCpp.mjs): the C++ version declares what the engine read of the Python program (ports, kinds, units,
// defaults, memory, clock), carries each Python method beside its C++ one, and gives zeros until written; Test's comparison of the two;
// the swap that keeps the Python program, and the way back. tests/engine/writeInCpp.mjs builds and runs them through the engine.

import assert from 'node:assert/strict';
import test from 'node:test';
import { backToPrevious, compareOutputs, cppClassName, cppNumber, cppVersionOfPython, pythonMethods, swapToCpp } from '../src/writeInCpp.mjs';

const pidPython = `from konjugate.v2 import Clock, Constant, Input, Memory, Node, Output, Parameter, Random


class PidController(Node):
    measurement = Input("K")
    max_power = Constant("W")
    power = Output("W")

    def evaluate(self, t, x):
        # The command is held between samples.
        return self.outputs(power=x.held)

    def advance(self, step, x, m):
        m.held = min(x.max_power, 1.0)
`;

const pidDescription = {
    program: 'PidController', kind: 'node',
    inputs: [
        { key: 'measurement', kind: 'input', unit: 'K', line: 5 },
        { key: 'setpoint', kind: 'parameter', unit: 'K', line: 6 },
        { key: 'maxPower', kind: 'constant', unit: 'W', line: 7 },
        { key: 'sensorNoise', kind: 'constant', unit: 'K', default: 0, line: 8 },
        { key: 'period', kind: 'constant', unit: 's', default: 0.01, line: 9 }
    ],
    outputs: [{ key: 'power', unit: 'W', line: 10 }],
    memory: [
        { name: 'integral', type: 'real', count: 1, unit: 'K*s', start: [0], line: 11 },
        { name: 'held', type: 'real', count: 1, unit: 'W', start: [12.5], line: 12 },
        { name: 'ticks', type: 'integer', count: 1, unit: '', start: [3], line: 13 },
        { name: 'on', type: 'flag', count: 1, unit: '', start: [1], line: 14 },
        { name: 'window', type: 'reals', count: 3, unit: 'K', start: [1, 2, 3.5], line: 15 },
        { name: 'noise', type: 'random', count: 1, unit: '', start: null, line: 16 }
    ],
    clock: { period: null, constant: 'period', line: 17 }
};

test('the C++ version declares every port, memory value and the clock as the engine read them from the Python program', () => {
    const cpp = cppVersionOfPython(pidDescription, pidPython, { title: 'Heater' });
    assert.match(cpp, /class PidController final : public k::Node \{/);
    assert.match(cpp, /k::Input measurement\{this, "measurement", "K"\};/);
    assert.match(cpp, /k::Parameter setpoint\{this, "setpoint", "K"\};/);
    assert.match(cpp, /k::Constant maxPower\{this, "maxPower", "W"\};/);
    assert.match(cpp, /k::Constant sensorNoise\{this, "sensorNoise", "K", k::optional\(0\.0\)\};/);
    assert.match(cpp, /k::Output power\{this, "power", "W"\};/);
    assert.match(cpp, /k::Clock clock\{this, period\};/, 'A clock whose period is a constant reads that constant.');
    assert.match(cpp, /k::Memory<double> integral\{this, "integral", 0\.0, "K\*s"\};/);
    assert.match(cpp, /k::Memory<double> held\{this, "held", 12\.5, "W"\};/);
    assert.match(cpp, /k::Memory<std::int64_t> ticks\{this, "ticks", 3\};/);
    assert.match(cpp, /k::Memory<bool> on\{this, "on", true\};/);
    assert.match(cpp, /k::Memory<std::array<double, 3>> window\{this, "window", \{1\.0, 2\.0, 3\.5\}, "K"\};/);
    assert.match(cpp, /k::Memory<k::Random> noise\{this, "noise"\};/);
    // Declaration order is the engine's order.
    assert.ok(cpp.indexOf('measurement{') < cpp.indexOf('setpoint{') && cpp.indexOf('setpoint{') < cpp.indexOf('power{'));
    // Each method: zeros until written, the Python it replaces above it.
    assert.match(cpp, /\/\/ def evaluate\(self, t, x\):\n\s+\/\/ {5}# The command is held between samples\.\n\s+\/\/ {5}return self\.outputs\(power=x\.held\)\n\s+void evaluate\(double t, const k::Inputs& x, k::Outputs& y\) const override \{/);
    assert.match(cpp, /y\[power\] = 0\.0;/);
    assert.match(cpp, /\/\/ def advance\(self, step, x, m\):\n\s+\/\/ {5}m\.held = min\(x\.max_power, 1\.0\)\n\s+void advance\(const k::Step& step, const k::Inputs& x, k::MemoryWriter& m\) const override \{/);
    assert.match(cpp, /std::unique_ptr<k::Program> createProgram\(\) \{ return std::make_unique<PidController>\(\); \}/);
    assert.match(cpp, /^\/\/ The C\+\+ version of Heater's Python program/);
});

test('a relationship program returns its one output; one with no memory has no advance(); a numeric clock is written as a number', () => {
    const cpp = cppVersionOfPython({
        program: 'Conduction', kind: 'relationship',
        inputs: [{ key: 'hot', kind: 'input', unit: 'K' }, { key: 'cold', kind: 'input', unit: 'K' }, { key: 'conductance', kind: 'parameter', unit: 'W/K' }],
        outputs: [{ key: 'warming', unit: 'K/s' }], memory: [], clock: null
    }, 'class Conduction(Relationship):\n    def evaluate(self, t, x):\n        return x.conductance * (x.hot - x.cold)\n');
    assert.match(cpp, /class Conduction final : public k::Relationship \{/);
    assert.match(cpp, /double evaluate\(double t, const k::Inputs& x\) const override \{[\s\S]*return 0\.0;/);
    assert.doesNotMatch(cpp, /advance\(/);
    assert.doesNotMatch(cpp, /k::Clock/);
    assert.match(cpp, /\/\/ {5}return x\.conductance \* \(x\.hot - x\.cold\)/);
    const clocked = cppVersionOfPython({ program: 'Sampler', kind: 'node', inputs: [], outputs: [{ key: 'a', unit: '' }, { key: 'b', unit: '' }], memory: [], clock: { period: 0.25 } }, '');
    assert.match(clocked, /k::Clock clock\{this, 0\.25\};/);
    assert.match(clocked, /y\[a\] = 0\.0;\n\s+y\[b\] = 0\.0;/);
});

test('names: a key that is not a C++ identifier, two keys that would clash, an initialize() and a jacobian() of the Python program', () => {
    const cpp = cppVersionOfPython({
        program: '3-way valve', kind: 'relationship',
        inputs: [{ key: 'class', kind: 'input', unit: '' }, { key: 'flow-rate', kind: 'input', unit: 'm3/s' }],
        outputs: [{ key: 'out', unit: '' }], memory: [], clock: null
    }, 'class X(Relationship):\n    def initialize(self, setup, m):\n        pass\n\n    def evaluate(self, t, x):\n        return 0\n\n    def jacobian(self, t, x, d):\n        d.out = 1\n');
    assert.match(cpp, /class Program3wayvalve final/);
    assert.ok(!/k::Input class\{/.test(cpp), 'A C++ keyword is never a member name.');
    assert.match(cpp, /k::Input flow_rate\{this, "flow-rate", "m3\/s"\};/, 'A key that is not an identifier keeps its key and gets a member that is one.');
    assert.match(cpp, /void initialize\(const k::Setup&, k::MemoryWriter&\) override \{/);
    assert.match(cpp, /\/\/ def jacobian\(self, t, x, d\):/);
    assert.equal(cppClassName(''), 'Program');
    assert.equal(cppClassName('Heater'), 'Heater');
});

test('numbers are written so C++ reads back the same double', () => {
    assert.equal(cppNumber(0), '0.0');
    assert.equal(cppNumber(-2.5), '-2.5');
    assert.equal(cppNumber(1e-7), '1e-7');
    assert.equal(cppNumber(12), '12.0');
    assert.equal(cppNumber(Infinity), 'std::numeric_limits<double>::infinity()');
    assert.equal(cppNumber(NaN), 'std::numeric_limits<double>::quiet_NaN()');
});

test('pythonMethods takes each method of the class with its body and comments, and stops at the next method or the class end', () => {
    const methods = pythonMethods('class A(Node):\n    x = Input("K")\n\n    def evaluate(self, t, x):\n        # note\n        a = 1\n\n        return a\n\n    def advance(self, step, x, m):\n        m.y = 2\n\nprint("after")\n');
    assert.deepEqual(methods.evaluate, ['def evaluate(self, t, x):', '    # note', '    a = 1', '', '    return a']);
    assert.deepEqual(methods.advance, ['def advance(self, step, x, m):', '    m.y = 2']);
});

const trace = (values) => ({ rows: values.map((power, step) => ({ step, time: step * 0.01, outputs: { power } })) });

test('Test\'s comparison: identical to the bit, close within the last digits, or the first output that differs', () => {
    assert.deepEqual(compareOutputs(trace([0, 157.6575, 157.815]), trace([0, 157.6575, 157.815])), { agreement: 'identical', largest: 0, first: null, steps: 3 });
    const close = compareOutputs(trace([1, 2.0000000000000004]), trace([1, 2]));
    assert.equal(close.agreement, 'close');
    assert.ok(close.largest > 0 && close.largest < 1e-15);
    const differs = compareOutputs(trace([1, 2, 3]), trace([1, 2.5, 3]));
    assert.equal(differs.agreement, 'differs');
    assert.deepEqual(differs.first, { key: 'power', step: 1, time: 0.01, cpp: 2, python: 2.5 });
    assert.equal(compareOutputs(trace([1, 2]), trace([1])).agreement, 'differs', 'A step one has and the other lacks differs.');
    assert.equal(compareOutputs({ rows: [{ step: 0, outputs: { a: 1 } }] }, { rows: [{ step: 0, outputs: { a: 1, b: 2 } }] }).first.key, 'b');
    assert.equal(compareOutputs(trace([NaN]), trace([NaN])).agreement, 'identical');
    assert.equal(compareOutputs(trace([]), trace([])).agreement, 'none');
});

test('Use the C++ program swaps the implementation and keeps the Python program; Back to the Python program swaps it back', () => {
    const python = { kind: 'python', providerApiVersion: 2, source: 'class P(Relationship): ...', bindings: [{ key: 'hot', kind: 'state', stateId: 11 }], output: { role: 'target', key: 'warming', stateId: 21 }, seed: 7 };
    const swapped = swapToCpp(python, 'class P final : public k::Relationship {};', { now: new Date('2026-12-04T10:00:00Z') });
    assert.equal(swapped.kind, 'cpp');
    assert.equal(swapped.providerApiVersion, 2);
    assert.equal(swapped.source, 'class P final : public k::Relationship {};');
    assert.deepEqual([swapped.bindings, swapped.output, swapped.seed], [python.bindings, python.output, 7], 'Bindings, output and seed are as they were.');
    assert.deepEqual(swapped.previous, [{ kind: 'python', providerApiVersion: 2, source: 'class P(Relationship): ...', replacedAt: '2026-12-04T10:00:00.000Z' }]);
    assert.equal(python.kind, 'python', 'The implementation given is not changed.');
    const back = backToPrevious(swapped, { now: new Date('2026-12-04T11:00:00Z') });
    assert.equal(back.kind, 'python');
    assert.equal(back.source, python.source);
    assert.deepEqual(back.previous, [{ kind: 'cpp', providerApiVersion: 2, source: swapped.source, replacedAt: '2026-12-04T11:00:00.000Z' }], 'The C++ program is kept in its stead.');
    assert.equal(backToPrevious(python), null);
    let kept = python;
    for (let index = 0; index < 8; index += 1) kept = swapToCpp({ ...kept, kind: 'python' }, `v${index}`);
    assert.equal(kept.previous.length, 5, 'At most five are kept.');
});
