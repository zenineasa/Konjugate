/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Take a model out as an FMU and back" (docs/proposals/fmuImportWorkflow.md, stage 9), starting from the Spring Mass Damper example:
// the model run and its results kept to compare, exported as an FMI 3.0 FMU, tried as a node beside the model it came from (in the same
// window, as the tour lives in it), run again and compared with the original, identical; then two of the FMI standard's own example FMUs
// (examples/tutorialFmus/, the Reference FMUs Dahlquist and Feedthrough) put in the library, added, connected and run, where the
// connection is read a step late. Desktop only: the web edition runs no FMU.

import { t } from '../i18n.mjs';

export const fmuRoundTripValues = Object.freeze({
    runSeconds: 10,
    // What the exported FMU is called (its model's name, the example's file name) and its first output, by which the card finds it.
    exported: 'springMassDamper',
    source: { name: 'Dahlquist', output: 'x' },
    reader: { name: 'Feedthrough', input: 'float64ContinuousInput', inputName: 'Float64_continuous_input' },
    fmus: ['tutorialFmus/Dahlquist.fmu', 'tutorialFmus/Feedthrough.fmu']
});
const values = fmuRoundTripValues;

const fmuNode = (document, name) => (document.nodes ?? []).find((node) => node.name === name && node.implementation?.kind === 'fmi') ?? null;

// Feedthrough's continuous input reads Dahlquist's x.
export function fmusConnected(document) {
    const source = fmuNode(document ?? {}, values.source.name);
    const reader = fmuNode(document ?? {}, values.reader.name);
    const x = source?.states?.find((state) => state.symbol === values.source.output);
    const binding = reader?.implementation?.bindings?.find((item) => item.key === values.reader.input);
    return Boolean(x && binding?.kind === 'state' && binding.nodeId === source.id && binding.stateId === x.id);
}

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.fmuRoundTrip.welcome.title'); },
        get text() { return t('tutorials.fmuRoundTrip.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.fmuRoundTrip.welcome.next'); }, done: () => true
    },
    {
        id: 'run',
        get title() { return t('tutorials.fmuRoundTrip.run.title'); },
        get text() { return t('tutorials.fmuRoundTrip.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.resultEnd >= values.runSeconds - 1e-9 || ui.keptForComparison
    },
    {
        id: 'keep',
        get title() { return t('tutorials.fmuRoundTrip.keep.title'); },
        get text() { return t('tutorials.fmuRoundTrip.keep.text'); },
        target: (ui) => (ui.closeResultsAsking ? '#keepCloseResults' : '#closeResults'), skip: 'keepResults',
        done: ({ ui }) => ui.keptForComparison
    },
    {
        id: 'export',
        get title() { return t('tutorials.fmuRoundTrip.export.title'); },
        get text() { return t('tutorials.fmuRoundTrip.export.text'); },
        target: (ui) => (ui.exportDialogOpen ? '#exportCodeFormat' : '#exportCodeButton'), skip: 'exportFmu3',
        done: ({ ui }) => ui.exportedKinds.includes('fmu3')
    },
    {
        id: 'try',
        get title() { return t('tutorials.fmuRoundTrip.try.title'); },
        get text() { return t('tutorials.fmuRoundTrip.try.text'); },
        target: (ui) => (ui.exportNoticeOpen ? '#exportFmuTry' : '#exportCodeButton'), skip: 'tryFmuHere',
        done: ({ document }) => Boolean(fmuNode(document, values.exported))
    },
    {
        id: 'compare',
        get title() { return t('tutorials.fmuRoundTrip.compare.title'); },
        get text() { return t('tutorials.fmuRoundTrip.compare.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.comparedWithOriginal
    },
    {
        id: 'library',
        get title() { return t('tutorials.fmuRoundTrip.library.title'); },
        get text() { return t('tutorials.fmuRoundTrip.library.text', { sourceName: values.source.name, readerName: values.reader.name }); },
        target: (ui) => (ui.resultsOpen ? '#closeResults' : '#addButton'), fill: 'putExampleFmus', get fillLabel() { return t('tutorials.fmuRoundTrip.library.fill'); }, skip: 'addExampleFmus',
        done: ({ document }) => Boolean(fmuNode(document, values.source.name) && fmuNode(document, values.reader.name))
    },
    {
        id: 'connect',
        get title() { return t('tutorials.fmuRoundTrip.connect.title'); },
        get text() { return t('tutorials.fmuRoundTrip.connect.text', { readerName: values.reader.name, readerInputName: values.reader.inputName, sourceName: values.source.name, sourceOutput: values.source.output }); },
        target: (ui) => ui.labelOf(values.reader.name) ?? '#addButton', skip: 'connectExampleFmus',
        done: ({ document }) => fmusConnected(document)
    },
    {
        id: 'runConnected',
        get title() { return t('tutorials.fmuRoundTrip.runConnected.title'); },
        get text() { return t('tutorials.fmuRoundTrip.runConnected.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => fmusConnected(ui.runModel)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.fmuRoundTrip.finish.title'); },
        get text() { return t('tutorials.fmuRoundTrip.finish.text', { readerName: values.reader.name, sourceName: values.source.name }); },
        advance: 'next', get nextLabel() { return t('tutorials.fmuRoundTrip.finish.next'); }, done: () => false
    }
]);

export const fmuRoundTrip = Object.freeze({
    id: 'fmuRoundTrip',
    get title() { return t('tutorials.fmuRoundTrip.title'); },
    get summary() { return t('tutorials.fmuRoundTrip.summary'); },
    minutes: 6,
    area: 'results',
    tags: ['FMU', 'FMI', 'co-simulation', 'export', 'import', 'compare', 'round trip', 'connect', 'Reference FMUs'],
    start: { from: 'example', example: 'springMassDamper.kjt' },
    editions: ['desktop'],
    fmus: values.fmus,
    steps
});
