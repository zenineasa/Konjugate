/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Parameters and run settings" (docs/proposals/tutorials.md), starting from the Spring Mass Damper example, whose two relationships each
// carry their own copy of the mass (1 kg): the Parameters table that lists every parameter in the model, the two copies made one shared
// parameter, its value changed once in the table, and a run whose settings and execution summary are read. A mass of 2 kg against the same
// spring bounces √2 times slower: a period of about 4.4 s instead of 3.1 s.

import { t } from '../i18n.mjs';

export const parametersAndRunsValues = Object.freeze({
    spring: { relationship: 'Spring force', parameterId: 10 },
    damper: { relationship: 'Damper force', parameterId: 13 },
    mass: { name: 'Mass', symbol: 'mass', from: 1, to: 2 },
    node: 'Suspended mass',
    runSeconds: 20
});
const values = parametersAndRunsValues;

const sharedMass = (document) => (document?.sharedParameters ?? []).find((shared) => shared.symbol === values.mass.symbol) ?? null;
const linked = (document, relationship) => {
    const shared = sharedMass(document);
    const edge = (document?.edges ?? []).find((candidate) => candidate.name === relationship);
    return Boolean(shared && (edge?.parameters ?? []).some((parameter) => parameter.symbol === values.mass.symbol && parameter.sharedParameterId === shared.id));
};
const bothLinked = (document) => linked(document, values.spring.relationship) && linked(document, values.damper.relationship);
const heavier = (document) => bothLinked(document) && Number(sharedMass(document).value) === values.mass.to;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.parametersAndRuns.welcome.title'); },
        get text() { return t('tutorials.parametersAndRuns.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.parametersAndRuns.welcome.next'); }, done: () => true
    },
    {
        id: 'openTable',
        get title() { return t('tutorials.parametersAndRuns.openTable.title'); },
        get text() { return t('tutorials.parametersAndRuns.openTable.text'); },
        target: '#parametersButton', skip: 'openParameters',
        done: ({ document, ui }) => ui.parametersOpen || sharedMass(document) !== null
    },
    {
        id: 'share',
        get title() { return t('tutorials.parametersAndRuns.share.title'); },
        get text() { return t('tutorials.parametersAndRuns.share.text', { springRelationship: values.spring.relationship }); },
        target: (ui) => (ui.edgeEditorFor === values.spring.relationship ? ui.edgeEditorTab !== 'parameters' ? '#edgeEditor [data-editor-tab="parameters"]' : `#edgeEditorParameters [data-parameter-id="${values.spring.parameterId}"] [data-shared-select]` : '#parametersPanel'),
        skip: 'shareParameter', relationship: values.spring.relationship, parameterId: values.spring.parameterId, choice: 'new',
        done: ({ document }) => linked(document, values.spring.relationship)
    },
    {
        id: 'linkSecond',
        get title() { return t('tutorials.parametersAndRuns.linkSecond.title'); },
        get text() { return t('tutorials.parametersAndRuns.linkSecond.text', { damperRelationship: values.damper.relationship }); },
        target: (ui) => (ui.edgeEditorFor === values.damper.relationship ? ui.edgeEditorTab !== 'parameters' ? '#edgeEditor [data-editor-tab="parameters"]' : `#edgeEditorParameters [data-parameter-id="${values.damper.parameterId}"] [data-shared-select]` : ui.relationshipRowOf(values.damper.relationship)),
        skip: 'shareParameter', relationship: values.damper.relationship, parameterId: values.damper.parameterId, choice: 'mass',
        done: ({ document }) => bothLinked(document)
    },
    {
        id: 'changeOnce',
        get title() { return t('tutorials.parametersAndRuns.changeOnce.title'); },
        get text() { return t('tutorials.parametersAndRuns.changeOnce.text', { massFrom: values.mass.from, massTo: values.mass.to }); },
        target: (ui) => (ui.parametersOpen ? '#parametersBody tr.sharedRow input[data-field="value"]' : '#parametersButton'),
        skip: 'setSharedValue', symbol: values.mass.symbol, value: values.mass.to,
        done: ({ document }) => heavier(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.parametersAndRuns.run.title'); },
        get text() { return t('tutorials.parametersAndRuns.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => heavier(ui.runModel)
    },
    {
        id: 'summary',
        get title() { return t('tutorials.parametersAndRuns.summary.title'); },
        get text() { return t('tutorials.parametersAndRuns.summary.text'); },
        target: '#executionSummaryButton', skip: 'openExecutionSummary',
        done: ({ ui }) => ui.executionSummaryShown
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.parametersAndRuns.plot.title'); },
        get text() { return t('tutorials.parametersAndRuns.plot.text', { node: values.node }); },
        // The table opened at the start sits over the canvas, the mass's label among what it can cover: its × first.
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.parametersOpen ? '#closeParametersPanel' : ui.labelOf(values.node)), skip: 'plotNode', node: values.node,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.node)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.parametersAndRuns.finish.title'); },
        get text() { return t('tutorials.parametersAndRuns.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.parametersAndRuns.finish.next'); }, done: () => false
    }
]);

export const parametersAndRuns = Object.freeze({
    id: 'parametersAndRuns',
    get title() { return t('tutorials.parametersAndRuns.title'); },
    get summary() { return t('tutorials.parametersAndRuns.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['parameters', 'parameters table', 'shared parameter', 'share', 'link', 'run settings', 'time step', 'output interval', 'execution', 'parallel', 'threads', 'execution summary', 'mechanical'],
    start: { from: 'example', example: 'springMassDamper.kjt' },
    editions: ['desktop', 'web'],
    steps
});
