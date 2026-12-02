/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Write a relationship as a program" (docs/proposals/tutorials.md), starting from the Thermal Equilibrium example: its Conduction
// relationship written again as a Python program that declares the two temperatures it reads, bound to them in the code editor's Ports,
// its contribution added in code.
// With 0.05 (the example's conductance of 50 W/K over its capacitance of 1000 J/K) the program gives exactly the equation's result, the
// two bodies at 320.07 and 319.93 K after 60 s, acting both ways as the equation did. A program runs in a process of its own, with Python
// (or a C++ compiler, for C++) on the computer, so this tutorial is for the desktop app.

import { t } from '../i18n.mjs';

export const programRelationshipValues = Object.freeze({
    relationship: 'Conduction',
    cold: 'Cold body',
    bindings: [{ key: 'hot', reference: 'source.temperature' }, { key: 'cold', reference: 'target.temperature' }],
    line: '        return 0.05 * (x.hot - x.cold)',
    runSeconds: 60
});
const values = programRelationshipValues;

const conduction = (document) => (document?.edges ?? []).find((edge) => edge.name === values.relationship);
const isPython = (document) => conduction(document)?.implementation?.kind === 'python';
const bound = (document) => {
    const bindings = conduction(document)?.implementation?.bindings ?? [];
    return values.bindings.every(({ key, reference }) => bindings.some((binding) => binding.key === key && binding.kind === 'state' && binding.role === reference.split('.')[0]));
};
// The program declares both keys as inputs (hot = Input()), and returns something computed from both (a comment that mentions them is
// not enough): one that reads a key it does not declare fails when it is run.
const written = (document) => {
    const lines = String(conduction(document)?.implementation?.source ?? '').split('\n').filter((line) => !line.trim().startsWith('#'));
    const declares = (key) => lines.some((line) => new RegExp(`^\\s*${key}\\s*=\\s*Input\\(`).test(line));
    return values.bindings.every(({ key }) => declares(key))
        && lines.some((line) => /^\s*return\b/.test(line) && line.includes('x.hot') && line.includes('x.cold'));
};

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.programRelationship.welcome.title'); },
        get text() { return t('tutorials.programRelationship.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.programRelationship.welcome.next'); }, done: () => true
    },
    {
        id: 'open',
        get title() { return t('tutorials.programRelationship.open.title'); },
        get text() { return t('tutorials.programRelationship.open.text', { relationship: values.relationship }); },
        target: (ui) => ui.relationshipRowOf(values.relationship), skip: 'openRelationship', relationship: values.relationship,
        done: ({ document, ui }) => ui.edgeEditorFor === values.relationship || isPython(document)
    },
    {
        id: 'switch',
        get title() { return t('tutorials.programRelationship.switch.title'); },
        get text() { return t('tutorials.programRelationship.switch.text'); },
        target: '#editEdgeWrittenAs', skip: 'setImplementation', relationship: values.relationship, kind: 'python',
        done: ({ document }) => isPython(document)
    },
    {
        id: 'write',
        get title() { return t('tutorials.programRelationship.write.title'); },
        get text() { return t('tutorials.programRelationship.write.text'); },
        target: () => '#editOpenProviderEditor', skip: 'writeProgram', relationship: values.relationship, line: values.line,
        done: ({ document }) => written(document)
    },
    {
        id: 'bind',
        get title() { return t('tutorials.programRelationship.bind.title'); },
        get text() { return t('tutorials.programRelationship.bind.text', { bindings0Reference: values.bindings[0].reference, bindings1Reference: values.bindings[1].reference }); },
        target: () => '#editEdgeProviderSection .programBindLink', skip: 'setProgramBindings', relationship: values.relationship, bindings: values.bindings,
        done: ({ document }) => bound(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.programRelationship.run.title'); },
        get text() { return t('tutorials.programRelationship.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => written(ui.runModel)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.programRelationship.plot.title'); },
        get text() { return t('tutorials.programRelationship.plot.text', { cold: values.cold }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.cold)), skip: 'plotNode', node: values.cold,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.cold)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.programRelationship.finish.title'); },
        get text() { return t('tutorials.programRelationship.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.programRelationship.finish.next'); }, done: () => false
    }
]);

export const programRelationship = Object.freeze({
    id: 'programRelationship',
    get title() { return t('tutorials.programRelationship.title'); },
    get summary() { return t('tutorials.programRelationship.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['program', 'Python', 'C++', 'code', 'provider', 'bindings', 'relationship', 'implementation', 'script', 'thermal', 'conduction'],
    start: { from: 'example', example: 'thermalEquilibrium.kjt' },
    editions: ['desktop'],
    steps
});
