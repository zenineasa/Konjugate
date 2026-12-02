/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Equations that do more" (docs/proposals/tutorials.md), starting from the Thermal Equilibrium example: its one relationship acting both
// ways (one equation, applied equal and opposite to both bodies); a node's own equation, a source term, letting the hot body leak heat to
// a 290 K room; and a state that is an Update rather than a Rate, a Celsius reading of the hot body whose term is its value, worked out
// afresh after each step instead of integrated (docs/proposals/ratesAndUpdates.md). Without the leak the pair meets at 320 K (the example's own result); with it, both drift down towards 290 K.

import { latch } from './latches.mjs';
import { t } from '../i18n.mjs';

export const equationsThatDoMoreValues = Object.freeze({
    relationship: 'Conduction',
    hot: 'Hot body',
    lossLatex: String.raw`-0.01\cdot(\mathrm{temperature}-290)`,
    // The new state's name is typed in the person's language; it is checked by its symbol, which is code and the same in every language.
    celsius: Object.freeze({ get name() { return t('tutorials.equationsThatDoMore.value.celsius'); }, symbol: 'temperatureCelsius', unit: '°C', latex: String.raw`\mathrm{temperature}-273.15` }),
    runSeconds: 60
});
const values = equationsThatDoMoreValues;

const hot = (document) => (document?.nodes ?? []).find((node) => node.name === values.hot);
// The hot body's own parts on a state, by its symbol, whose equation has `mark` in it and reads as an equation (its MathJSON is there
// only then): a part typed half-way, which the model reports as an error and which stops a run, is not the step done.
const termsFor = (document, symbol, mark) => (hot(document)?.sourceTerms ?? []).filter((term) => {
    const state = hot(document).states.find((candidate) => candidate.id === term.expressionModel?.output?.stateId || candidate.symbol === term.state);
    return state?.symbol === symbol && String(term.expression ?? term.expressionModel?.latex ?? '').includes(mark) && term.expressionModel?.mathJson != null;
});
const leaking = (document) => termsFor(document, 'temperature', '290').some((term) => !term.setsValue);
const hasCelsius = (document) => (hot(document)?.states ?? []).some((state) => state.symbol === values.celsius.symbol);
// The Celsius reading is an Update: its state says so, or, in a file that says no kinds, its term sets its value.
const celsiusIsUpdate = (document) => (hot(document)?.states ?? []).some((state) => state.symbol === values.celsius.symbol && state.kind === 'update');
const setsCelsius = (document) => termsFor(document, values.celsius.symbol, '273.15').some((term) => term.setsValue === true || celsiusIsUpdate(document));
const card = (symbol) => `#nodeEditorStates .stateCard[data-symbol="${symbol}"]`;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.equationsThatDoMore.welcome.title'); },
        get text() { return t('tutorials.equationsThatDoMore.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.equationsThatDoMore.welcome.next'); }, done: () => true
    },
    {
        id: 'bothWays',
        // Its card opens on the Equations tab, where Direction is: it waits for Next, so the card is read before the step moves on.
        waitForNext: true,
        get title() { return t('tutorials.equationsThatDoMore.bothWays.title'); },
        get text() { return t('tutorials.equationsThatDoMore.bothWays.text', { relationship: values.relationship }); },
        target: (ui) => (ui.edgeEditorFor === values.relationship ? (ui.edgeEditorTab === 'equations' ? '#editEdgeDirection' : '#edgeEditor [data-editor-tab="equations"]') : ui.relationshipRowOf(values.relationship)),
        skip: 'openRelationship', relationship: values.relationship, tab: 'equations',
        // Kept once Direction has been on screen: the next step opens the Hot body, which closes this card.
        done: latch(({ document, ui }) => (ui.edgeEditorFor === values.relationship && ui.edgeEditorTab === 'equations') || leaking(document))
    },
    {
        id: 'sourceTerm',
        get title() { return t('tutorials.equationsThatDoMore.sourceTerm.title'); },
        get text() { return t('tutorials.equationsThatDoMore.sourceTerm.text', { hot: values.hot, relationship: values.relationship }); },
        target: (ui) => (ui.nodeEditorFor === values.hot ? `${card('temperature')} .ownPart` : ui.labelOf(values.hot)),
        skip: 'addSourceTerm', node: values.hot, state: 'temperature', latex: values.lossLatex, setsValue: false,
        done: ({ document }) => leaking(document)
    },
    {
        id: 'addState',
        get title() { return t('tutorials.equationsThatDoMore.addState.title'); },
        get text() { return t('tutorials.equationsThatDoMore.addState.text', { hot: values.hot, celsiusName: values.celsius.name, celsiusSymbol: values.celsius.symbol, celsiusUnit: values.celsius.unit }); },
        target: (ui) => (ui.nodeEditorFor === values.hot ? '#editAddState' : ui.labelOf(values.hot)),
        skip: 'addState', node: values.hot, get name() { return values.celsius.name; }, symbol: values.celsius.symbol, unit: values.celsius.unit,
        done: ({ document }) => hasCelsius(document)
    },
    {
        id: 'setValue',
        get title() { return t('tutorials.equationsThatDoMore.setValue.title'); },
        get text() { return t('tutorials.equationsThatDoMore.setValue.text', { celsiusSymbol: values.celsius.symbol }); },
        target: (ui) => (ui.nodeEditorFor === values.hot ? `${card(values.celsius.symbol)} .ownPart, #nodeEditorStates .stateFold[data-symbols~="${values.celsius.symbol}"] .stateSummary` : ui.labelOf(values.hot)),
        skip: 'addSourceTerm', node: values.hot, state: values.celsius.symbol, latex: values.celsius.latex, setsValue: true,
        done: ({ document }) => setsCelsius(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.equationsThatDoMore.run.title'); },
        get text() { return t('tutorials.equationsThatDoMore.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => leaking(ui.runModel) && setsCelsius(ui.runModel)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.equationsThatDoMore.plot.title'); },
        get text() { return t('tutorials.equationsThatDoMore.plot.text', { hot: values.hot }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.hot)), skip: 'plotNode', node: values.hot,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.hot)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.equationsThatDoMore.finish.title'); },
        get text() { return t('tutorials.equationsThatDoMore.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.equationsThatDoMore.finish.next'); }, done: () => false
    }
]);

export const equationsThatDoMore = Object.freeze({
    id: 'equationsThatDoMore',
    get title() { return t('tutorials.equationsThatDoMore.title'); },
    get summary() { return t('tutorials.equationsThatDoMore.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['own equation', 'source term', 'both ways', 'one way', 'bidirectional', 'directed', 'direction', 'directionality', 'sets value', 'algebraic', 'equation', 'state', 'node equation', 'thermal', 'conduction'],
    start: { from: 'example', example: 'thermalEquilibrium.kjt' },
    editions: ['desktop', 'web'],
    steps
});
