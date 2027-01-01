/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The code editor's Ports panel, as rows (docs/proposals/codeEditor.md, "Ports: the program in its model"): what the program declares,
// from the engine's description (describeProgram), each port beside what the model binds it to, in the model's names, with its unit,
// its value now and the conversion a run applies at the port (src/programPortUnits.mjs, the engine's own rule). Pure: the panel draws
// these rows and a unit test reads them.
//
// description: the engine's answer, { inputs, outputs, memory, clock } (null when there is none: a version 1 program, or no engine).
// context: what the project says of the program's bindings,
//   bindings: [{ key, label, unit, value, choice }]   each binding of an input; label '' when it reads nothing, unit null when not
//                                             known, choice the candidate it is (programBinding.mjs) when the project says
//   outputs:  [{ key, label, unit, rate }]    where each output goes; rate true for a Rate state (which takes unit/s)

import { inputPortConversion, outputPortConversion } from '../programPortUnits.mjs';
import { t } from '../i18n.mjs';
import { formatStateNumber } from '../renderer/valueFormat.mjs';

const tags = { input: 'IN', parameter: 'PAR', constant: 'CONST' };

const conversionNote = (conversion) => (conversion.error
    ? { note: `${t('codeEditor.unitsMismatch')} ${conversion.error}`, state: 'problem' }
    : { note: conversion.text ?? '', state: 'ok' });

// The words of a run that finds an input bound to nothing and with no default.
export function unboundInputSentence(key) {
    return t('codeEditor.unboundInput', { key });
}

export function portsTable(description, context = {}) {
    const bindings = context.bindings ?? [];
    const outputs = context.outputs ?? [];
    const rows = [];
    if (!description) {
        // Without a description (an older program, or no engine to read it): its bindings, by key, and nothing it cannot know.
        for (const binding of bindings) {
            rows.push({ group: 'input', tag: 'IN', key: binding.key, unit: '', bound: binding.label || null, value: binding.value ?? null,
                note: binding.label ? '' : t('codeEditor.notBound'), state: binding.label ? 'ok' : 'problem', line: null });
        }
        for (const output of outputs) {
            rows.push({ group: 'output', tag: 'OUT', key: output.key, unit: '', bound: output.label || null, value: null,
                note: output.label ? '' : t('codeEditor.notBound'), state: output.label ? 'ok' : 'problem', line: null, part: t(output.rate === false ? 'codeEditor.aValue' : 'codeEditor.aRate') });
        }
        return { rows, described: false };
    }

    const declaredInputs = new Set((description.inputs ?? []).map((port) => port.key));
    const declaredOutputs = new Set((description.outputs ?? []).map((port) => port.key));
    for (const port of description.inputs ?? []) {
        const binding = bindings.find((candidate) => candidate.key === port.key && candidate.label);
        const row = { group: 'input', tag: tags[port.kind] ?? 'IN', key: port.key, unit: port.unit ?? '', bound: binding?.label ?? null,
            value: binding ? binding.value ?? null : port.default ?? null, line: port.line ?? null, note: '', state: 'ok', choice: binding?.choice ?? null };
        if (binding) {
            Object.assign(row, conversionNote(inputPortConversion(binding.unit ?? '', port.unit ?? '')));
        } else if (port.default === undefined || port.default === null) {
            Object.assign(row, { note: unboundInputSentence(port.key), state: 'problem' });
        } else {
            row.note = t('codeEditor.notBoundItsDefault');
        }
        rows.push(row);
    }
    for (const port of description.outputs ?? []) {
        const output = outputs.find((candidate) => candidate.key === port.key && candidate.label);
        const row = { group: 'output', tag: 'OUT', key: port.key, unit: port.unit ?? '', bound: output?.label ?? null, value: null,
            line: port.line ?? null, part: output ? t(output.rate === false ? 'codeEditor.aValue' : 'codeEditor.aRate') : '', note: '', state: 'ok' };
        if (output) Object.assign(row, conversionNote(outputPortConversion(port.unit ?? '', { unit: output.unit ?? '', rate: output.rate !== false })));
        else Object.assign(row, { note: t('codeEditor.reachesNoState'), state: 'problem' });
        rows.push(row);
    }
    for (const memory of description.memory ?? []) {
        rows.push({ group: 'memory', tag: 'MEM', key: memory.name, unit: memory.unit ?? '', bound: null, line: memory.line ?? null,
            value: Array.isArray(memory.start) ? (memory.start.length === 1 ? memory.start[0] : memory.start) : null, note: '', state: 'ok' });
    }
    if (description.clock) {
        const period = description.clock.period;
        rows.push({ group: 'clock', tag: 'CLOCK', key: period === null || period === undefined ? t('codeEditor.clock') : t('codeEditor.every', { period: formatStateNumber(period) }),
            unit: '', bound: null, value: null, line: description.clock.line ?? null, note: description.clock.constant ? t('codeEditor.periodIs', { constant: description.clock.constant }) : '', state: 'ok' });
    }
    // A binding to a key the program no longer declares stays in sight, so nothing disappears without being noticed.
    for (const binding of bindings) {
        if (binding.label && !declaredInputs.has(binding.key)) {
            rows.push({ group: 'stale', tag: 'IN', key: binding.key, unit: '', bound: binding.label, value: binding.value ?? null, line: null,
                note: t('codeEditor.notAPort'), state: 'stale', choice: binding.choice ?? null });
        }
    }
    for (const output of outputs) {
        if (output.label && !declaredOutputs.has(output.key)) {
            rows.push({ group: 'stale', tag: 'OUT', key: output.key, unit: '', bound: output.label, value: null, line: null,
                note: t('codeEditor.notAPort'), state: 'stale' });
        }
    }
    return { rows, described: true };
}

// A value as the panel shows it: as every shown number is written (docs/proposals/numberDisplay.md), a list as its first values.
export function formatPortValue(value) {
    if (value === null || value === undefined) return '';
    if (Array.isArray(value)) return value.slice(0, 3).map(formatPortValue).join(', ') + (value.length > 3 ? ', …' : ''); // i18n-ignore: a value as code writes it
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    const number = Number(value);
    return Number.isFinite(number) ? formatStateNumber(number) : String(value);
}
