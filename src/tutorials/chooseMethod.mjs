/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Choose an integration method" (docs/proposals/tutorials.md; docs/proposals/integrators.md, Order of work 6), starting from the Spring
// Mass Damper example, on the signs Choosing a method gives (src/integrationMethods.mjs, methodGuide). Each method is met where it is the
// right one, through what the app already shows. The numbers come from running the example for 20 s at its 0.01 s step:
// - Euler, node by node, as shipped (damping 0.4 N·s/m): the bounce dies away from 0.1 m to under 0.004 m. Fine.
// - No damping: the check before every run says Explicit Euler grows an undamped oscillation (numericsUndampedOscillation) and offers
//   "Use semi-implicit" for the mass and "Use Runge–Kutta 4" for the run; Euler would swing to 0.11 m by 20 s, either fix keeps 0.1000 m.
// - A damper a thousand times too heavy for a spring this soft (2000 N·s/m, a ratio of about a million between its fast and slow rates):
//   Euler and Runge–Kutta 4 are unstable at the step; Adaptive (Tsit5) stays stable by itself but takes about 12,000 steps and rejects
//   about 2,000, its stiffness test raising adaptiveStepsLimitedByStiffness, which offers "Use Stiff"; Stiff (Rosenbrock) then takes about
//   2,000 steps, one each global step, and rejects 2, for the same answer.

import { adaptiveSolvers, defaultIntegrationMethod, methodOf, stiffSolvers } from '../integrationMethods.mjs';
import { edgeParameterChanged, edgeParameterValue } from './steps.mjs';
import { t } from '../i18n.mjs';

export const chooseMethodValues = Object.freeze({
    node: 'Suspended mass',
    nodeId: 1,
    damper: 'Damper force',
    damping: { symbol: 'dampingCoefficient', parameterId: 12, from: 0.4, undamped: 0, heavy: 2000 },
    runSeconds: 20,
    // What the Run dialog's Method is set to for Adaptive (its solver, Tsit5, is the dialog's default).
    adaptive: 'dormandPrince54',
    // The runs' numbers, as the cards round them (checked by the tutorial's interaction test).
    adaptiveSteps: 12000,
    adaptiveRejected: 2000,
    stiffSteps: 2000,
    stiffRejected: 2
});
const values = chooseMethodValues;

const dampingOf = (document) => edgeParameterValue(document, values.damper, values.damping.symbol);
const undamped = (document) => dampingOf(document) === values.damping.undamped;
const heavy = (document) => dampingOf(document) === values.damping.heavy;
const runConfigurationOf = (document) => (document?.runConfigurations ?? []).find((configuration) => configuration.id === document.activeRunConfigurationId) ?? null;
const methodIn = (document) => (document ? methodOf(runConfigurationOf(document)) : null);
const adaptive = (document) => adaptiveSolvers.some((solver) => solver.id === methodIn(document));
const stiff = (document) => stiffSolvers.some((solver) => solver.id === methodIn(document));
// The oscillation kept: the mass integrated semi-implicitly (or by Verlet), or the run made a whole-model method.
const integrationOf = (document) => (document?.nodes ?? []).find((node) => node.id === values.nodeId)?.numerics?.integration ?? 'explicit';
const oscillationFixed = (document) => ['semiImplicit', 'verlet'].includes(integrationOf(document)) || (methodIn(document) ?? defaultIntegrationMethod) !== defaultIntegrationMethod;
const dampingChanged = (document, start) => edgeParameterChanged(document, start, values.damper, values.damping.symbol);
const dampingInput = `#edgeEditorParameters [data-parameter-id="${values.damping.parameterId}"] input[data-field="value"]`;
const dampingTarget = (ui) => (ui.edgeEditorFor === values.damper ? ui.edgeEditorTab !== 'parameters' ? '#edgeEditor [data-editor-tab="parameters"]' : dampingInput : ui.relationshipRowOf(values.damper));
const runTarget = (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton');
const plotTarget = (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.node));
// Results come back with the heavy damper's run: every step about the undamped spring has been done.
const heavyRun = (ui) => heavy(ui.runModel);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.chooseMethod.welcome.title'); },
        get text() { return t('tutorials.chooseMethod.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.chooseMethod.welcome.next'); }, done: () => true
    },
    {
        id: 'runEuler',
        get title() { return t('tutorials.chooseMethod.runEuler.title'); },
        get text() { return t('tutorials.chooseMethod.runEuler.text', { runSeconds: values.runSeconds }); },
        target: runTarget, skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'plotEuler',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.chooseMethod.plotEuler.title'); },
        get text() { return t('tutorials.chooseMethod.plotEuler.text', { node: values.node }); },
        target: plotTarget, skip: 'plotNode', node: values.node,
        done: ({ ui }) => ui.plotsSeen.includes(values.node)
    },
    {
        id: 'closeResults',
        get title() { return t('tutorials.chooseMethod.closeResults.title'); },
        get text() { return t('tutorials.chooseMethod.closeResults.text'); },
        target: (ui) => (ui.closeResultsDialogOpen ? '#confirmCloseResults' : ui.openEditorClose ?? '#closeResults'), skip: 'closeResults',
        done: ({ document, start, ui }) => !ui.hasResult || dampingChanged(document, start)
    },
    {
        id: 'removeDamping',
        get title() { return t('tutorials.chooseMethod.removeDamping.title'); },
        get text() { return t('tutorials.chooseMethod.removeDamping.text', { damper: values.damper, dampingFrom: values.damping.from, dampingTo: values.damping.undamped }); },
        target: dampingTarget,
        skip: 'setParameter', relationship: values.damper, parameterId: values.damping.parameterId, value: values.damping.undamped,
        done: ({ document }) => undamped(document) || heavy(document)
    },
    {
        id: 'keepEnergy',
        get title() { return t('tutorials.chooseMethod.keepEnergy.title'); },
        get text() { return t('tutorials.chooseMethod.keepEnergy.text', { node: values.node }); },
        target: (ui) => (ui.validationPanelOpen ? '#validationIssues [data-action="useSemiImplicit"]' : '#validationSummary'),
        skip: 'useSemiImplicit', node: values.node,
        done: ({ document }) => oscillationFixed(document)
    },
    {
        id: 'runSteady',
        get title() { return t('tutorials.chooseMethod.runSteady.title'); },
        get text() { return t('tutorials.chooseMethod.runSteady.text', { runSeconds: values.runSeconds }); },
        target: runTarget, skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => oscillationFixed(ui.runModel) && (undamped(ui.runModel) || heavy(ui.runModel))
    },
    {
        id: 'plotSteady',
        waitForNext: true,
        get title() { return t('tutorials.chooseMethod.plotSteady.title'); },
        get text() { return t('tutorials.chooseMethod.plotSteady.text', { node: values.node }); },
        target: plotTarget, skip: 'plotNode', node: values.node,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.node) || heavyRun(ui)
    },
    {
        id: 'backToEditing',
        get title() { return t('tutorials.chooseMethod.backToEditing.title'); },
        get text() { return t('tutorials.chooseMethod.backToEditing.text'); },
        // The check's list, opened for the fix before, can cover the editor's × and the end of the timeline: its own × first.
        target: (ui) => (ui.closeResultsDialogOpen ? '#confirmCloseResults' : ui.validationPanelOpen ? '#closeValidationPanel' : ui.openEditorClose ?? '#closeResults'), skip: 'closeResults',
        done: ({ document, ui }) => !ui.hasResult || heavy(document)
    },
    {
        id: 'heavyDamper',
        get title() { return t('tutorials.chooseMethod.heavyDamper.title'); },
        get text() { return t('tutorials.chooseMethod.heavyDamper.text', { damper: values.damper, dampingTo: values.damping.heavy }); },
        target: dampingTarget,
        skip: 'setParameter', relationship: values.damper, parameterId: values.damping.parameterId, value: values.damping.heavy,
        done: ({ document }) => heavy(document)
    },
    {
        id: 'runAdaptive',
        get title() { return t('tutorials.chooseMethod.runAdaptive.title'); },
        get text() { return t('tutorials.chooseMethod.runAdaptive.text', { runSeconds: values.runSeconds }); },
        // In the Run dialog, Method first, then Start.
        target: (ui) => (!ui.runDialogOpen ? '#runButton' : ui.runDialog.method !== values.adaptive ? '#runMethod' : '#startRun'),
        skip: 'runModel', runSeconds: values.runSeconds, method: values.adaptive,
        done: ({ ui }) => heavy(ui.runModel) && (adaptive(ui.runModel) || stiff(ui.runModel))
    },
    {
        id: 'adaptiveSummary',
        waitForNext: true,
        get title() { return t('tutorials.chooseMethod.adaptiveSummary.title'); },
        get text() { return t('tutorials.chooseMethod.adaptiveSummary.text', { steps: values.adaptiveSteps, rejected: values.adaptiveRejected }); },
        target: '#executionSummaryButton', skip: 'openExecutionSummary',
        done: ({ document, ui }) => ui.executionSummarySeenSinceRun || stiff(document)
    },
    {
        id: 'useStiff',
        get title() { return t('tutorials.chooseMethod.useStiff.title'); },
        get text() { return t('tutorials.chooseMethod.useStiff.text'); },
        target: (ui) => (ui.stabilityFindingsOpen ? '#stabilityFindingsList .useStiffMethod' : '#stabilitySummaryButton'), skip: 'useStiff',
        done: ({ document }) => stiff(document)
    },
    {
        id: 'runStiff',
        get title() { return t('tutorials.chooseMethod.runStiff.title'); },
        get text() { return t('tutorials.chooseMethod.runStiff.text', { runSeconds: values.runSeconds }); },
        target: runTarget, skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => heavy(ui.runModel) && stiff(ui.runModel)
    },
    {
        id: 'stiffSummary',
        waitForNext: true,
        get title() { return t('tutorials.chooseMethod.stiffSummary.title'); },
        get text() { return t('tutorials.chooseMethod.stiffSummary.text', { steps: values.stiffSteps, rejected: values.stiffRejected }); },
        target: '#executionSummaryButton', skip: 'openExecutionSummary',
        done: ({ ui }) => ui.executionSummarySeenSinceRun && stiff(ui.runModel)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.chooseMethod.finish.title'); },
        get text() { return t('tutorials.chooseMethod.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.chooseMethod.finish.next'); }, done: () => false
    }
]);

export const chooseMethod = Object.freeze({
    id: 'chooseMethod',
    get title() { return t('tutorials.chooseMethod.title'); },
    get summary() { return t('tutorials.chooseMethod.summary'); },
    minutes: 6,
    area: 'modelling',
    tags: ['method', 'integration', 'integrator', 'solver', 'Euler', 'semi-implicit', 'Runge-Kutta', 'Runge–Kutta 4', 'RK4', 'adaptive', 'stiff', 'Rosenbrock', 'tolerance', 'energy', 'oscillation', 'accuracy', 'time step', 'spring', 'mechanical'],
    start: { from: 'example', example: 'springMassDamper.kjt' },
    editions: ['desktop', 'web'],
    steps
});
