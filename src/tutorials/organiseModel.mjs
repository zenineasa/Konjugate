/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Organise a larger model" (docs/proposals/tutorials.md), from an empty canvas: one thermal mass from the library, copied and pasted into
// three, one of them warmed, all three joined by one relationship group (one shared relationship, meshed between every pair of members, both ways),
// and the three put into a subsystem that is entered, run and left. With a coefficient of 0.1 per kelvin on each of a mass's two incoming
// relationships, three masses starting at 400, 293.15 and 293.15 K settle together at about 329 K within the 20 s run.

import { t } from '../i18n.mjs';
import { acceptedNames } from './steps.mjs';

export const organiseModelValues = Object.freeze({
    mass: { template: 'thermalMass', name: 'Thermal mass', symbol: 'temperature', from: 293.15, warm: 400 },
    count: 3,
    groupLatex: String.raw`0.1\cdot(\mathrm{sourceTemperature}-\mathrm{targetTemperature})`,
    // The subsystem's name is typed in the person's language; its open button is found under that or the English.
    get subsystem() { return t('tutorials.organiseModel.value.subsystem'); },
    englishSubsystem: 'Bodies',
    runSeconds: 20
});
const values = organiseModelValues;

const subsystemNames = () => acceptedNames(values.subsystem, values.englishSubsystem);
const masses = (document) => (document?.nodes ?? []).filter((node) => (node.states ?? []).some((state) => state.symbol === values.mass.symbol));
const warmed = (document) => masses(document).some((node) => node.states.some((state) => state.symbol === values.mass.symbol && Number(state.initialValue) === values.mass.warm));
const group = (document) => (document?.edgeGroups ?? []).find((candidate) => (candidate.memberNodeIds ?? []).length >= values.count) ?? null;
const groupWritten = (document) => {
    const definition = group(document)?.definition;
    return Boolean(definition && String(definition.equation ?? '').trim() && definition.output?.symbol === values.mass.symbol);
};
// A subsystem holding all three: membership is kept on each node, as its subsystem's id.
const nested = (document) => (document?.subsystems ?? []).some((subsystem) => (document.nodes ?? []).filter((node) => node.subsystemId === subsystem.id).length >= values.count);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.organiseModel.welcome.title'); },
        get text() { return t('tutorials.organiseModel.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.organiseModel.welcome.next'); }, done: () => true
    },
    {
        id: 'placeMass',
        get title() { return t('tutorials.organiseModel.placeMass.title'); },
        get text() { return t('tutorials.organiseModel.placeMass.text'); },
        target: (ui) => (ui.libraryOpen ? `[data-template-id="${values.mass.template}"]` : '#componentLibraryButton'),
        skip: 'placeTemplates', templates: [{ template: values.mass.template, name: values.mass.name }],
        done: ({ document }) => masses(document).length >= 1
    },
    {
        id: 'copyPaste',
        get title() { return t('tutorials.organiseModel.copyPaste.title'); },
        get text() { return t('tutorials.organiseModel.copyPaste.text'); },
        target: (ui) => (ui.canPaste ? '#pasteSelection' : ui.selectedCount ? '#copySelection' : ui.labelOf(values.mass.name)),
        skip: 'copyPasteNode', node: values.mass.name, copies: values.count - 1,
        done: ({ document }) => masses(document).length >= values.count
    },
    {
        id: 'warmOne',
        get title() { return t('tutorials.organiseModel.warmOne.title'); },
        get text() { return t('tutorials.organiseModel.warmOne.text', { massName: values.mass.name, massFrom: values.mass.from, massWarm: values.mass.warm }); },
        target: (ui) => (ui.nodeEditorFor === values.mass.name ? ui.stateFieldOf(values.mass.symbol) : ui.labelOf(values.mass.name)),
        skip: 'setStateValue', node: values.mass.name, symbol: values.mass.symbol, value: values.mass.warm,
        done: ({ document }) => warmed(document)
    },
    {
        id: 'selectAll',
        get title() { return t('tutorials.organiseModel.selectAll.title'); },
        get text() { return t('tutorials.organiseModel.selectAll.text'); },
        target: '#addButton', skip: 'selectAllNodes',
        done: ({ document, ui }) => ui.selectedCount >= values.count || group(document) !== null
    },
    {
        id: 'makeGroup',
        get title() { return t('tutorials.organiseModel.makeGroup.title'); },
        get text() { return t('tutorials.organiseModel.makeGroup.text'); },
        target: '#createEdgeGroup', skip: 'createGroup',
        done: ({ document }) => group(document) !== null
    },
    {
        id: 'groupEquation',
        get title() { return t('tutorials.organiseModel.groupEquation.title'); },
        get text() { return t('tutorials.organiseModel.groupEquation.text'); },
        target: '#groupMathField', skip: 'writeGroupEquation', latex: values.groupLatex, output: values.mass.symbol,
        done: ({ document }) => groupWritten(document)
    },
    {
        id: 'makeSubsystem',
        get title() { return t('tutorials.organiseModel.makeSubsystem.title'); },
        get text() { return t('tutorials.organiseModel.makeSubsystem.text', { subsystem: values.subsystem }); },
        target: (ui) => (ui.subsystemDialogOpen ? '#subsystemName' : '#createSubsystem'), skip: 'createSubsystem', get name() { return values.subsystem; },
        done: ({ document }) => nested(document)
    },
    {
        id: 'enter',
        get title() { return t('tutorials.organiseModel.enter.title'); },
        get text() { return t('tutorials.organiseModel.enter.text', { subsystem: values.subsystem }); },
        target: (ui) => (ui.insideSubsystem ? '#subsystemBreadcrumb' : subsystemNames().map((name) => ui.subsystemOpenOf(name)).find(Boolean) ?? null), skip: 'enterSubsystem',
        get name() { return values.subsystem; }, get names() { return subsystemNames(); },
        done: ({ ui }) => ui.enteredSubsystem
    },
    {
        id: 'run',
        get title() { return t('tutorials.organiseModel.run.title'); },
        get text() { return t('tutorials.organiseModel.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => groupWritten(ui.runModel)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.organiseModel.plot.title'); },
        get text() { return t('tutorials.organiseModel.plot.text', { massName: values.mass.name, massWarm: values.mass.warm }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.mass.name)), skip: 'plotNode', node: values.mass.name,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.mass.name)
    },
    {
        id: 'leave',
        get title() { return t('tutorials.organiseModel.leave.title'); },
        get text() { return t('tutorials.organiseModel.leave.text'); },
        target: '#subsystemBreadcrumb', skip: 'leaveSubsystem',
        done: ({ ui }) => ui.enteredSubsystem && !ui.insideSubsystem
    },
    {
        id: 'finish',
        get title() { return t('tutorials.organiseModel.finish.title'); },
        get text() { return t('tutorials.organiseModel.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.organiseModel.finish.next'); }, done: () => false
    }
]);

export const organiseModel = Object.freeze({
    id: 'organiseModel',
    get title() { return t('tutorials.organiseModel.title'); },
    get summary() { return t('tutorials.organiseModel.summary'); },
    minutes: 6,
    area: 'modelling',
    tags: ['subsystem', 'rename subsystem', 'dissolve', 'relationship group', 'edge group', 'group', 'mesh', 'copy', 'paste', 'select all', 'rectangle select', 'multi-select', 'organise', 'organize', 'hierarchy', 'my library', 'thermal'],
    start: { from: 'empty', fileName: 'Three bodies.kjt' },
    editions: ['desktop', 'web'],
    steps
});
