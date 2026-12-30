/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "A condition that holds at every instant" (docs/proposals/algebraicConstraints.md, Entry points), built on the Diode Clamp example: its
// starting model (examples/constraints/diodeClampToSolve.kjt) is the example with the junction's voltage left as a Rate. The person opens
// the Junction, chooses 0 = Σ on its voltage (a balance: the currents into it sum to zero at every instant; an equation that is not a balance would be a condition, Conditions and found states), runs it, and reads the
// junction's voltage in a plot. The numbers come from running the example under its own run configuration (Stiff, Rodas5P, five cycles,
// tests/engine/constraintExamples.mjs): the junction held near 0.69 V on the positive half-waves, down to about −2.9 V on the negative ones.

import { latch } from './latches.mjs';
import { t } from '../i18n.mjs';

export const conditionEveryInstantValues = Object.freeze({
    node: 'Junction',
    nodeId: 1,
    voltage: Object.freeze({ stateId: 2, symbol: 'voltage' }),
    // The run, as the example's run configuration gives it (five cycles of 50 Hz).
    runSeconds: 0.1,
    // The junction's voltage, as the plot shows it.
    clamp: 0.69,
    lowest: -2.9
});
const values = conditionEveryInstantValues;

const junction = (document) => (document?.nodes ?? []).find((node) => node.id === values.nodeId);
const voltageOf = (document) => (junction(document)?.states ?? []).find((state) => state.id === values.voltage.stateId);
const solved = (document) => voltageOf(document)?.kind === 'algebraic';
const card = `#nodeEditorStates .stateCard[data-symbol="${values.voltage.symbol}"]`;
const plotTarget = (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.node));

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.conditionEveryInstant.welcome.title'); },
        get text() { return t('tutorials.conditionEveryInstant.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.conditionEveryInstant.welcome.next'); }, done: () => true
    },
    {
        id: 'openJunction',
        get title() { return t('tutorials.conditionEveryInstant.openJunction.title'); },
        get text() { return t('tutorials.conditionEveryInstant.openJunction.text', { node: values.node }); },
        target: (ui) => (ui.nodeEditorFor === values.node ? null : ui.labelOf(values.node)),
        skip: 'openNode', node: values.node,
        // Kept once seen: the run that follows locks the card.
        done: latch(({ document, ui }) => ui.nodeEditorFor === values.node || solved(document))
    },
    {
        id: 'chooseZero',
        get title() { return t('tutorials.conditionEveryInstant.chooseZero.title'); },
        get text() { return t('tutorials.conditionEveryInstant.chooseZero.text', { node: values.node }); },
        // On the card: the left side of Voltage's equation, then, with its choices open, 0 =. One of the two is on the page at a time.
        target: (ui) => (ui.nodeEditorFor === values.node
            ? `${card} .stateKind[aria-expanded="false"], ${card} .kindChooser:not([hidden]) .kindOption[data-kind="algebraic"]` : ui.labelOf(values.node)),
        skip: 'chooseStateKind', node: values.node, state: values.voltage.symbol, kind: 'algebraic',
        done: ({ document }) => solved(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.conditionEveryInstant.run.title'); },
        get text() { return t('tutorials.conditionEveryInstant.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => solved(ui.runModel)
    },
    {
        id: 'readVoltage',
        waitForNext: true,
        get title() { return t('tutorials.conditionEveryInstant.readVoltage.title'); },
        get text() { return t('tutorials.conditionEveryInstant.readVoltage.text', { node: values.node, clamp: values.clamp, lowest: values.lowest }); },
        target: plotTarget, skip: 'plotNode', node: values.node,
        done: ({ ui }) => solved(ui.runModel) && ui.plotsSeen.includes(values.node)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.conditionEveryInstant.finish.title'); },
        get text() { return t('tutorials.conditionEveryInstant.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.conditionEveryInstant.finish.next'); }, done: () => false
    }
]);

export const conditionEveryInstant = Object.freeze({
    id: 'conditionEveryInstant',
    get title() { return t('tutorials.conditionEveryInstant.title'); },
    get summary() { return t('tutorials.conditionEveryInstant.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['algebraic', 'algebraic state', 'balance', 'condition', 'conditions', 'found', 'constraint', 'constraints', '0 =', 'DAE', 'Kirchhoff', 'junction', 'node', 'diode', 'clamp',
        'Newton', 'every instant', 'circuit', 'electrical', 'Stiff', 'Rodas5P'],
    start: { from: 'example', example: 'constraints/diodeClampToSolve.kjt' },
    editions: ['desktop', 'web'],
    steps
});
