/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Fix an unstable model" (docs/proposals/tutorials.md), starting from the Spring Mass Damper example: a spring made a hundred times
// stiffer is too fast for the step the model is run at, the pre-run check warns before anything is run, its warning leads to the
// relationship it blames and says how many substeps the mass needs, and raising them clears the warning. The numbers come from the engine's
// own validator: at the default 0.01 s step, a stiffness of 400 N/m makes it ask for at least 11 substeps on the Suspended mass (it has 4),
// and names the relationship's Mass parameter as the main driver.

import { edgeParameterValue } from './steps.mjs';
import { t } from '../i18n.mjs';

export const fixInstabilityValues = Object.freeze({
    spring: 'Spring force',
    stiffness: { symbol: 'stiffness', parameterId: 9, from: 4, to: 400 },
    mass: { name: 'Suspended mass', id: 1, substepsFrom: 4, substepsTo: 11 },
    warning: 'numericsPotentiallyUnstable',
    runSeconds: 10
});
const values = fixInstabilityValues;

const substepsOf = (document) => Number((document?.nodes ?? []).find((node) => node.id === values.mass.id)?.numerics?.substepsPerGlobalStep ?? 1);
const fixed = (document) => substepsOf(document) >= values.mass.substepsTo;
const stiffened = (document) => edgeParameterValue(document, values.spring, values.stiffness.symbol) === values.stiffness.to;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.fixInstability.welcome.title'); },
        get text() { return t('tutorials.fixInstability.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.fixInstability.welcome.next'); }, done: () => true
    },
    {
        id: 'stiffen',
        get title() { return t('tutorials.fixInstability.stiffen.title'); },
        get text() { return t('tutorials.fixInstability.stiffen.text', { spring: values.spring, stiffnessFrom: values.stiffness.from, stiffnessTo: values.stiffness.to }); },
        target: (ui) => (ui.edgeEditorFor === values.spring ? ui.edgeEditorTab !== 'parameters' ? '#edgeEditor [data-editor-tab="parameters"]' : `#edgeEditorParameters [data-parameter-id="${values.stiffness.parameterId}"] input[data-field="value"]` : ui.relationshipRowOf(values.spring)),
        skip: 'setParameter', relationship: values.spring, parameterId: values.stiffness.parameterId, value: values.stiffness.to,
        done: ({ document }) => stiffened(document)
    },
    {
        id: 'seeWarning',
        get title() { return t('tutorials.fixInstability.seeWarning.title'); },
        get text() { return t('tutorials.fixInstability.seeWarning.text'); },
        target: '#validationSummary', skip: 'openValidationList',
        done: ({ document, ui }) => ui.validationPanelOpen || ui.followedIssue === values.warning || fixed(document)
    },
    {
        id: 'followWarning',
        get title() { return t('tutorials.fixInstability.followWarning.title'); },
        get text() { return t('tutorials.fixInstability.followWarning.text', { massName: values.mass.name }); },
        target: '#validationIssues', skip: 'followStabilityWarning', warning: values.warning,
        done: ({ document, ui }) => ui.followedIssue === values.warning || fixed(document)
    },
    {
        id: 'raiseSubsteps',
        get title() { return t('tutorials.fixInstability.raiseSubsteps.title'); },
        get text() { return t('tutorials.fixInstability.raiseSubsteps.text', { massSubstepsTo: values.mass.substepsTo, massName: values.mass.name, massSubstepsFrom: values.mass.substepsFrom }); },
        target: (ui) => (ui.nodeEditorFor === values.mass.name ? (ui.numericsTabShown ? '#editNodeSubsteps' : '#nodeEditor [data-editor-tab="numerics"]') : ui.labelOf(values.mass.name)),
        skip: 'setSubsteps', node: values.mass.name, substeps: values.mass.substepsTo,
        done: ({ document, ui }) => fixed(document) && !ui.validationCodes.includes(values.warning)
    },
    {
        id: 'run',
        get title() { return t('tutorials.fixInstability.run.title'); },
        get text() { return t('tutorials.fixInstability.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => fixed(ui.runModel) && stiffened(ui.runModel)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.fixInstability.plot.title'); },
        get text() { return t('tutorials.fixInstability.plot.text', { massName: values.mass.name }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.mass.name)), skip: 'plotNode', node: values.mass.name,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.mass.name)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.fixInstability.finish.title'); },
        get text() { return t('tutorials.fixInstability.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.fixInstability.finish.next'); }, done: () => false
    }
]);

export const fixInstability = Object.freeze({
    id: 'fixInstability',
    get title() { return t('tutorials.fixInstability.title'); },
    get summary() { return t('tutorials.fixInstability.summary'); },
    minutes: 3,
    area: 'modelling',
    tags: ['stability', 'unstable', 'numerics', 'substeps', 'time step', 'warning', 'validation', 'diverge', 'blow up', 'stiff', 'spring', 'mechanical'],
    start: { from: 'example', example: 'springMassDamper.kjt' },
    editions: ['desktop', 'web'],
    steps
});
