/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "A ball that bounces" (docs/proposals/tutorials.md; docs/proposals/resetAtEvent.md, Order of work 1), starting from the Bouncing Ball
// example: its reset under Velocity read on the Ball's card, its jumps plotted, a reset of the person's own added under Height with
// "+ Add a reset" (h⁺ = 0, the tidiness the example's guide calls optional), and the same model under Euler, node by node, whose execution
// summary says its resets were applied at substep ends, up to a substep late, before Runge–Kutta 4 is put back from the Run dialog.
// The numbers come from running the example for 5 s at its 0.01 s step:
// - as shipped, under Runge–Kutta 4: 17 resets, each at its located instant, and the ball resting a rounding below the floor;
// - with h⁺ = 0 added, under Euler, node by node: 26 resets applied at substep ends, up to 0.01 s late, the ball still bouncing at 5 s;
// - with h⁺ = 0 added, under Runge–Kutta 4: 34 resets, and the ball resting at exactly 0.

import { latch } from './latches.mjs';
import { methodOf } from '../integrationMethods.mjs';
import { t } from '../i18n.mjs';

export const ballThatBouncesValues = Object.freeze({
    node: 'Ball',
    nodeId: 1,
    velocity: Object.freeze({ stateId: 3, symbol: 'velocity' }),
    height: Object.freeze({ stateId: 2, symbol: 'height' }),
    // The value typed into the new reset under Height, and its condition (the node's first reset's, which "+ Add a reset" starts from).
    restValue: '0',
    runSeconds: 5,
    // The runs' numbers, as the cards give them (checked by the tutorial's interaction test).
    resets: 17,
    eulerResets: 26,
    eulerLate: 0.01,
    restResets: 34,
    euler: 'nodeByNode',
    located: 'rungeKutta4'
});
const values = ballThatBouncesValues;

const ball = (document) => (document?.nodes ?? []).find((node) => node.id === values.nodeId);
// The reset of the person's own: under Height, setting it to 0, with a condition that reads (its MathJSON is there only then).
const rests = (document) => (ball(document)?.resets ?? []).some((reset) => Number(reset.stateId) === values.height.stateId
    && reset.value?.mathJson === 0 && reset.when?.mathJson != null);
const runConfigurationOf = (document) => (document?.runConfigurations ?? []).find((configuration) => configuration.id === document.activeRunConfigurationId) ?? null;
const methodIn = (document) => (document ? methodOf(runConfigurationOf(document)) : null);
const resetsOf = (symbol) => `#nodeEditorStates .stateResets[data-state-id="${values[symbol].stateId}"]`;
const folded = (symbol) => `#nodeEditorStates .stateFold[data-symbols~="${values[symbol].symbol}"] .stateSummary`;
const closeTarget = (ui) => (ui.closeResultsDialogOpen ? '#confirmCloseResults' : ui.openEditorClose ?? '#closeResults');
const plotTarget = (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.node));
// A run that asks for a method: the results closed first, then Run, Method (or the line under it that sets it), and Start.
const runWith = (method, methodTarget) => (ui) => (ui.hasResult ? closeTarget(ui)
    : !ui.runDialogOpen ? '#runButton' : ui.runDialog.method !== method ? methodTarget : '#startRun');
const ranUnderEuler = latch(({ ui }) => rests(ui.runModel) && methodIn(ui.runModel) === values.euler);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.ballThatBounces.welcome.title'); },
        get text() { return t('tutorials.ballThatBounces.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.ballThatBounces.welcome.next'); }, done: () => true
    },
    {
        id: 'seeReset',
        // Its text says what the line means: it waits for Next once the card is open.
        waitForNext: true,
        get title() { return t('tutorials.ballThatBounces.seeReset.title'); },
        get text() { return t('tutorials.ballThatBounces.seeReset.text', { node: values.node }); },
        target: (ui) => (ui.nodeEditorFor === values.node ? `${resetsOf('velocity')} .resetLine, ${folded('velocity')}` : ui.labelOf(values.node)),
        skip: 'openNode', node: values.node,
        // Kept once seen: the run that follows locks the card.
        done: latch(({ ui }) => ui.nodeEditorFor === values.node)
    },
    {
        id: 'run',
        get title() { return t('tutorials.ballThatBounces.run.title'); },
        get text() { return t('tutorials.ballThatBounces.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'plotJumps',
        waitForNext: true,
        get title() { return t('tutorials.ballThatBounces.plotJumps.title'); },
        get text() { return t('tutorials.ballThatBounces.plotJumps.text', { node: values.node, resets: values.resets }); },
        target: plotTarget, skip: 'plotNode', node: values.node,
        done: ({ ui }) => ui.plotsSeen.includes(values.node)
    },
    {
        id: 'closeResults',
        get title() { return t('tutorials.ballThatBounces.closeResults.title'); },
        get text() { return t('tutorials.ballThatBounces.closeResults.text', { node: values.node }); },
        target: closeTarget, skip: 'closeResults',
        done: ({ document, ui }) => !ui.hasResult || rests(document)
    },
    {
        id: 'addReset',
        get title() { return t('tutorials.ballThatBounces.addReset.title'); },
        get text() { return t('tutorials.ballThatBounces.addReset.text', { node: values.node, value: values.restValue }); },
        // On the card: the new line's value while it is still empty, else "+ Add a reset" under Height (its line opened first if folded).
        target: (ui) => (ui.nodeEditorFor === values.node
            ? `${resetsOf('height')} .resetLine.invalid .resetValue, ${resetsOf('height')} .addReset, ${folded('height')}` : ui.labelOf(values.node)),
        skip: 'addReset', node: values.node, state: values.height.symbol, value: values.restValue,
        done: ({ document }) => rests(document)
    },
    {
        id: 'runEuler',
        get title() { return t('tutorials.ballThatBounces.runEuler.title'); },
        get text() { return t('tutorials.ballThatBounces.runEuler.text', { runSeconds: values.runSeconds }); },
        target: runWith(values.euler, '#runMethod'),
        skip: 'runModel', runSeconds: values.runSeconds, method: values.euler,
        // Kept once run: the run under Runge–Kutta 4 that ends the tutorial replaces it.
        done: ranUnderEuler
    },
    {
        id: 'eulerSummary',
        waitForNext: true,
        get title() { return t('tutorials.ballThatBounces.eulerSummary.title'); },
        get text() { return t('tutorials.ballThatBounces.eulerSummary.text', { resets: values.eulerResets, late: values.eulerLate, runSeconds: values.runSeconds }); },
        target: '#executionSummaryButton', skip: 'openExecutionSummary',
        done: latch(({ ui }) => ui.executionSummarySeenSinceRun && rests(ui.runModel) && methodIn(ui.runModel) === values.euler)
    },
    {
        id: 'runLocated',
        get title() { return t('tutorials.ballThatBounces.runLocated.title'); },
        get text() { return t('tutorials.ballThatBounces.runLocated.text', { runSeconds: values.runSeconds }); },
        target: runWith(values.located, '#runMethodParticipation .runUseRungeKutta4'),
        skip: 'runModel', runSeconds: values.runSeconds, method: values.located,
        done: ({ ui }) => rests(ui.runModel) && methodIn(ui.runModel) === values.located
    },
    {
        id: 'finish',
        get title() { return t('tutorials.ballThatBounces.finish.title'); },
        get text() { return t('tutorials.ballThatBounces.finish.text', { resets: values.restResets }); },
        advance: 'next', get nextLabel() { return t('tutorials.ballThatBounces.finish.next'); }, done: () => false
    }
]);

export const ballThatBounces = Object.freeze({
    id: 'ballThatBounces',
    get title() { return t('tutorials.ballThatBounces.title'); },
    get summary() { return t('tutorials.ballThatBounces.summary'); },
    minutes: 5,
    area: 'modelling',
    tags: ['reset', 'resets', 'event', 'events', 'bounce', 'bouncing', 'ball', 'collision', 'impact', 'jump', 'restitution', 'when', 'instant',
        'hybrid', 'Zeno', 'Euler', 'Runge–Kutta 4', 'mechanical'],
    start: { from: 'example', example: 'bouncingBall.kjt' },
    editions: ['desktop', 'web'],
    steps
});
