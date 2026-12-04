/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Write it in C++ (docs/proposals/oneCompilerEveryPlatform.md, Part B, "Python programs"; recommendation 13): a Python program cannot go
// into an FMU or a C++ export, and Konjugate never translates one. What it does instead: a C++ program declaring exactly what the
// Python one declares (its ports with their keys, kinds, units and defaults, its memory with types, units and start values, its clock),
// with the Python methods beside each C++ method as comments, for a person (or the assistant) to write the C++ body; Test running both
// on the same inputs and saying whether every output agrees; and the swap, which keeps the Python program with the implementation.
//
// The declarations come from the engine's own reading of the Python program (describeProgram, docs/engineCli.md): what the engine runs
// is what the C++ version declares, never a guess from the text.

import { cppMember } from './providerTemplate.mjs';

const cppString = (text) => `"${String(text ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// A number as C++ reads it back to the same double ("0.0", "1e-06", "-2.5").
export function cppNumber(value) {
    const number = Number(value);
    if (Number.isNaN(number)) return 'std::numeric_limits<double>::quiet_NaN()';
    if (!Number.isFinite(number)) return number > 0 ? 'std::numeric_limits<double>::infinity()' : '-std::numeric_limits<double>::infinity()';
    const text = String(number);
    return /[.eE]/.test(text) ? text : `${text}.0`;
}

const portTypes = { input: 'k::Input', parameter: 'k::Parameter', constant: 'k::Constant' };

// A C++ class name from the Python one: kept when it is a C++ identifier, else made one.
export function cppClassName(name) {
    const cleaned = String(name ?? '').replace(/[^A-Za-z0-9_]/g, '');
    if (!cleaned) return 'Program';
    return /^[0-9]/.test(cleaned) ? `Program${cleaned}` : cleaned;
}

function memoryDeclaration(entry, member) {
    const name = cppString(entry.name);
    const unit = entry.unit ? `, ${cppString(entry.unit)}` : '';
    const start = Array.isArray(entry.start) ? entry.start : [];
    switch (entry.type) {
    case 'random':
        return `k::Memory<k::Random> ${member}{this, ${name}};`;
    case 'integer':
        return `k::Memory<std::int64_t> ${member}{this, ${name}, ${Math.trunc(Number(start[0] ?? 0))}${unit}};`;
    case 'flag':
        return `k::Memory<bool> ${member}{this, ${name}, ${Number(start[0] ?? 0) !== 0 ? 'true' : 'false'}${unit}};`;
    case 'reals': {
        const count = Number(entry.count) || start.length;
        return `k::Memory<std::array<double, ${count}>> ${member}{this, ${name}, {${start.map(cppNumber).join(', ')}}${unit}};`;
    }
    default:
        return `k::Memory<double> ${member}{this, ${name}, ${cppNumber(start[0] ?? 0)}${unit}};`;
    }
}

// The methods of a Python program's class, each as its lines (indentation kept), by name: what goes beside each C++ method as a comment.
export function pythonMethods(source) {
    const lines = String(source ?? '').split(/\r?\n/);
    const methods = {};
    let current = null;
    let indent = null;
    for (const line of lines) {
        const definition = /^(\s+)def\s+(\w+)\s*\(/.exec(line);
        if (definition && (indent === null || definition[1].length <= indent)) {
            indent = definition[1].length;
            current = definition[2];
            methods[current] = [line.slice(indent)];
            continue;
        }
        if (current === null) continue;
        if (line.trim() && !line.startsWith(' '.repeat(indent + 1)) && !/^\s*#/.test(line)) {
            current = null;
            continue;
        }
        methods[current].push(line.slice(Math.min(indent, line.length - line.trimStart().length)));
    }
    for (const name of Object.keys(methods)) {
        while (methods[name].length && !methods[name].at(-1).trim()) methods[name].pop();
    }
    return methods;
}

const commented = (lines, prefix) => (lines ?? []).map((line) => `${prefix}// ${line}`.trimEnd());

// The C++ version of a Python program in the current format. `description` is describeProgram's answer for it ({ program, kind:
// 'node' | 'relationship', inputs: [{ key, kind, unit, default }], outputs: [{ key, unit }], memory: [{ name, type, count, unit,
// start }], clock: { period, constant } | null }). Every declaration is written; each method's body gives zeros and carries the
// Python method above it as a comment, so it builds and runs at once and Test says it does not agree until it is written.
export function cppVersionOfPython(description, pythonSource, { title = '' } = {}) {
    const inputs = description?.inputs ?? [];
    const outputs = description?.outputs ?? [];
    const memory = description?.memory ?? [];
    const node = description?.kind === 'node' || outputs.length !== 1;
    const className = cppClassName(description?.program);
    const members = new Map();
    const member = (key) => {
        if (!members.has(key)) {
            // A key may be any string the file binds (Python's name="flow-rate"): the member is a C++ identifier near it.
            let name = cppMember(String(key).replace(/[^A-Za-z0-9_]+/g, '_').replace(/^(?=[0-9])/, 'p') || 'port');
            while ([...members.values()].includes(name)) name = `${name}_`;
            members.set(key, name);
        }
        return members.get(key);
    };
    const methods = pythonMethods(pythonSource);
    const declarations = [];
    for (const port of inputs) {
        const type = portTypes[port.kind] ?? 'k::Input';
        const optional = port.default === undefined || port.default === null ? '' : `, k::optional(${cppNumber(port.default)})`;
        declarations.push(`    ${type} ${member(port.key)}{this, ${cppString(port.key)}, ${cppString(port.unit ?? '')}${optional}};`);
    }
    for (const port of outputs) declarations.push(`    k::Output ${member(port.key)}{this, ${cppString(port.key)}, ${cppString(port.unit ?? '')}};`);
    const clock = description?.clock;
    if (clock) {
        const period = clock.constant ? member(clock.constant) : cppNumber(clock.period);
        declarations.push('', `    k::Clock clock{this, ${period}};`);
    }
    if (memory.length) declarations.push('', ...memory.map((entry) => `    ${memoryDeclaration(entry, member(entry.name))}`));

    const body = [];
    if (methods.initialize) {
        body.push('', ...commented(methods.initialize, '    '),
            '    void initialize(const k::Setup&, k::MemoryWriter&) override {', '        // Write the C++ of initialize() above here.', '    }');
    }
    body.push('', ...commented(methods.evaluate, '    '));
    if (node) {
        body.push('    void evaluate(double t, const k::Inputs& x, k::Outputs& y) const override {', '        (void)t; (void)x;',
            '        // Write the C++ of evaluate() above here; every output must be set.',
            ...outputs.map((port) => `        y[${member(port.key)}] = 0.0;`), '    }');
    } else {
        body.push('    double evaluate(double t, const k::Inputs& x) const override {', '        (void)t; (void)x;',
            '        // Write the C++ of evaluate() above here.', '        return 0.0;', '    }');
    }
    if (methods.advance || memory.length) {
        body.push('', ...commented(methods.advance, '    '),
            '    void advance(const k::Step& step, const k::Inputs& x, k::MemoryWriter& m) const override {', '        (void)step; (void)x; (void)m;',
            '        // Write the C++ of advance() above here: memory changes only here, through m.', '    }');
    }
    if (methods.jacobian) {
        body.push('', '    // The Python program gives its own jacobian(), below. A C++ program may give one too (docs/programs.md, "Jacobians, for',
            '    // Stiff"); without it the engine works it out by small changes.', ...commented(methods.jacobian, '    '));
    }
    const header = title ? `// The C++ version of ${title}'s Python program (Write it in C++): the same ports, memory and clock.` // i18n-ignore: code written into a C++ source file, which stays English
        : '// The C++ version of a Python program (Write it in C++): the same ports, memory and clock.'; // i18n-ignore: code written into a C++ source file, which stays English
    return [
        header,
        '// Each method gives zeros until its body is written; the Python it replaces is above it. Test runs both on the same inputs.',
        '',
        '#include <konjugate/sdk/v2/program.hpp>',
        '',
        '#include <algorithm>',
        '#include <array>',
        '#include <cmath>',
        '#include <cstdint>',
        '#include <limits>',
        '#include <memory>',
        '',
        'namespace k = konjugate::sdk::v2;',
        '',
        'namespace {',
        '',
        `class ${className} final : public ${node ? 'k::Node' : 'k::Relationship'} {`,
        'public:',
        ...declarations,
        ...body,
        '};',
        '',
        '}',
        '',
        `std::unique_ptr<k::Program> createProgram() { return std::make_unique<${className}>(); }`,
        ''
    ].join('\n');
}

// Whether every output agrees between two Test traces on the same inputs (the engine's testProgram trace: { rows: [{ step, time,
// outputs }] }): 'identical' (to the bit), 'close' (within `tolerance`, relative, the last digits), or 'differs', with the first
// difference ({ key, step, time, cpp, python }) and the largest relative difference seen. Memory is the program's own business and is
// not compared; a step or an output one has and the other lacks differs.
export function compareOutputs(cppTrace, pythonTrace, { tolerance = 1e-9 } = {}) {
    const cppRows = cppTrace?.rows ?? [];
    const pythonRows = pythonTrace?.rows ?? [];
    let largest = 0;
    let first = null;
    let close = false;
    const steps = Math.max(cppRows.length, pythonRows.length);
    for (let index = 0; index < steps; index += 1) {
        const cppRow = cppRows[index];
        const pythonRow = pythonRows[index];
        const keys = [...new Set([...Object.keys(cppRow?.outputs ?? {}), ...Object.keys(pythonRow?.outputs ?? {})])];
        for (const key of keys) {
            const cpp = cppRow?.outputs?.[key];
            const python = pythonRow?.outputs?.[key];
            if (Object.is(cpp, python)) continue;
            const both = typeof cpp === 'number' && typeof python === 'number' && Number.isFinite(cpp) && Number.isFinite(python);
            const relative = both ? Math.abs(cpp - python) / Math.max(Math.abs(cpp), Math.abs(python), Number.MIN_VALUE) : Infinity;
            largest = Math.max(largest, relative);
            if (relative <= tolerance) { close = true; continue; }
            first ??= { key, step: cppRow?.step ?? pythonRow?.step ?? index, time: cppRow?.time ?? pythonRow?.time ?? null, cpp: cpp ?? null, python: python ?? null };
        }
    }
    if (!steps) return { agreement: 'none', largest: 0, first: null, steps: 0 };
    return { agreement: first ? 'differs' : close ? 'close' : 'identical', largest, first, steps };
}

// The swap: the implementation as the C++ program, its bindings and outputs as they were, and the Python program it replaces kept
// with it (`previous`, newest last, at most `keep`), so it can be brought back. The engine reads none of `previous`.
export function swapToCpp(implementation, cppSource, { now = new Date(), keep = 5 } = {}) {
    const replaced = { kind: implementation.kind, providerApiVersion: implementation.providerApiVersion ?? 2, source: implementation.source ?? '', replacedAt: now.toISOString() };
    return {
        ...structuredClone(implementation),
        kind: 'cpp',
        providerApiVersion: 2,
        source: cppSource,
        previous: [...(implementation.previous ?? []), replaced].slice(-keep)
    };
}

// The Python program kept by the last swap, back in place, and the C++ one kept in its stead. Null when there is none to bring back.
export function backToPrevious(implementation, { now = new Date(), keep = 5 } = {}) {
    const previous = implementation.previous ?? [];
    const last = previous.at(-1);
    if (!last) return null;
    const replaced = { kind: implementation.kind, providerApiVersion: implementation.providerApiVersion ?? 2, source: implementation.source ?? '', replacedAt: now.toISOString() };
    return {
        ...structuredClone(implementation),
        kind: last.kind,
        providerApiVersion: last.providerApiVersion ?? 2,
        source: last.source,
        previous: [...previous.slice(0, -1), replaced].slice(-keep)
    };
}
