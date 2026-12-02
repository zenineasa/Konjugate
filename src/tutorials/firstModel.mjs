/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The guided first-model tour (docs/proposals/guidedTour.md), the first of the tutorials (docs/proposals/tutorials.md): from an empty
// canvas to a first run. Its checks ask whether things exist, since the model it starts from is empty and only grows over the tour.
// The rules every tutorial's steps follow are in ./steps.mjs.

import { t } from '../i18n.mjs';
import { acceptedNames, isAcceptedName } from './steps.mjs';

// The names the tour asks for are typed in the person's language (Heizer, Block, Temperatur in German), keeping the initials the
// relationship's card shortens them to (H, B), and each its form inside a sentence (the heater; der Heizer); each check takes that or the English name (`englishName`), what the tour asked for before
// it was translated. The state's symbol is code, the same in every language.
export const firstModelValues = Object.freeze({
    source: Object.freeze({ get name() { return t('tutorials.firstModel.value.heater'); }, get nameInSentence() { return t('tutorials.firstModel.value.heaterInSentence'); }, englishName: 'Heater', temperature: 350 }),
    target: Object.freeze({ get name() { return t('tutorials.firstModel.value.block'); }, englishName: 'Block', temperature: 300 }),
    state: Object.freeze({ get name() { return t('tutorials.firstModel.value.temperature'); }, get nameInSentence() { return t('tutorials.firstModel.value.temperatureInSentence'); }, englishName: 'Temperature', symbol: 'temperature', unit: 'K' }),
    // A new relationship has no parameters: `k` is typed, and made one by the action under the field. Its card writes each
    // end's state with that node's short name (Heater → H, Block → B), and what is typed in those names is stored in its own.
    typedEquation: String.raw`k\cdot(\mathrm{temperature}_{\mathrm{H}}-\mathrm{temperature}_{\mathrm{B}})`,
    runSeconds: 10
});
// The names a node the tour asks for may have: in the person's language, or in English.
export const firstModelNames = (value) => acceptedNames(value.name, value.englishName);

// A node's label on the canvas, under whichever of its names it has.
const labelOf = (ui, value) => firstModelNames(value).map((name) => ui.labelOf(name)).find(Boolean) ?? null;
const nodesWithState = (document) => (document?.nodes ?? []).filter((node) => (node.states ?? []).length > 0);
// A node defined as asked: its name, and a state with the asked symbol starting at the asked value.
const defined = (document, value) => (document?.nodes ?? []).some((node) => isAcceptedName(node.name, firstModelNames(value))
    && (node.states ?? []).some((state) => state.symbol === firstModelValues.state.symbol && Number(state.initialValue) === value.temperature));
const edgesBetweenNodes = (document) => {
    const ids = new Set((document?.nodes ?? []).map((node) => node.id));
    return (document?.edges ?? []).filter((edge) => edge.source?.nodeId !== edge.target?.nodeId && ids.has(edge.source?.nodeId) && ids.has(edge.target?.nodeId));
};

// What a relationship's formula gives, from its MathJSON, with each symbol's value from `valueOf(symbol)`; undefined for anything this
// small reader does not know, so a formula written some other way is never turned down for it.
const evaluate = (expression, valueOf) => {
    if (typeof expression === 'number') return expression;
    if (typeof expression === 'string') return valueOf(expression);
    if (expression && typeof expression === 'object' && !Array.isArray(expression) && 'num' in expression) return Number(expression.num);
    if (!Array.isArray(expression)) return undefined;
    const [operator, ...operands] = expression;
    const values = operands.map((operand) => evaluate(operand, valueOf));
    if (values.some((value) => value === undefined || Number.isNaN(value))) return undefined;
    switch (operator) {
        case 'Add': return values.reduce((sum, value) => sum + value, 0);
        case 'Subtract': return values.length === 1 ? -values[0] : values.slice(1).reduce((difference, value) => difference - value, values[0]);
        case 'Multiply': return values.reduce((product, value) => product * value, 1);
        case 'Divide': return values[0] / values[1];
        case 'Negate': return -values[0];
        case 'Delimiter': return values.length === 1 ? values[0] : undefined;
        default: return undefined;
    }
};
// The tour's formula is k·(T_H − T_B), whatever it is written like: checked at two points, where k·T_H − T_B and the like differ from it.
// A formula this reader cannot follow is taken as written (the engine has already said it is valid).
const movesHeatAsAsked = (mathJson) => [[1, 350, 300], [2, 300, 350]].every(([k, source, target]) => {
    const value = evaluate(mathJson, (symbol) => (/^source/i.test(symbol) ? source : /^target/i.test(symbol) ? target : symbol === 'k' ? k : undefined));
    return value === undefined || Math.abs(value - k * (source - target)) < 1e-9;
});

// `target` is the selector the step points at (or a function of the interface facts, for a step whose target moves); `fill` names
// the action the "Fill this in for me" button performs, which the renderer supplies.
const steps = Object.freeze([
    {
        // Looked up when shown, not here: on the web this module can run before the page's language is set (src/renderer/startLanguage.mjs).
        id: 'welcome',
        get title() { return t('tour.welcome.title'); },
        get text() { return t('tour.welcome.text'); },
        get nextLabel() { return t('tour.welcome.start'); },
        advance: 'next', done: () => true
    },
    {
        id: 'addNode',
        get title() { return t('tutorials.firstModel.addNode.title'); },
        get text() { return t('tutorials.firstModel.addNode.text'); },
        target: '#addButton', skip: 'newNode',
        done: ({ document }) => nodesWithState(document).length >= 1
    },
    {
        id: 'firstNode',
        get title() { return t('tutorials.firstModel.firstNode.title', { sourceInSentence: firstModelValues.source.nameInSentence }); },
        get text() { return t('tutorials.firstModel.firstNode.text', { sourceName: firstModelValues.source.name, stateName: firstModelValues.state.name, stateSymbol: firstModelValues.state.symbol, sourceTemperature: firstModelValues.source.temperature, stateUnit: firstModelValues.state.unit }); },
        target: '#nodeEditor', fill: 'sourceNode', skip: 'sourceNode',
        done: ({ document }) => defined(document, firstModelValues.source)
    },
    {
        id: 'secondNode',
        get title() { return t('tutorials.firstModel.secondNode.title'); },
        get text() { return t('tutorials.firstModel.secondNode.text', { targetName: firstModelValues.target.name, stateName: firstModelValues.state.name, stateSymbol: firstModelValues.state.symbol, targetTemperature: firstModelValues.target.temperature, stateUnit: firstModelValues.state.unit }); },
        target: (ui) => (ui.nodeEditorFor && !isAcceptedName(ui.nodeEditorFor, firstModelNames(firstModelValues.source)) ? '#nodeEditor' : '#addButton'), fill: 'targetNode', skip: 'targetNode',
        done: ({ document }) => defined(document, firstModelValues.target)
    },
    {
        id: 'addEdge',
        get title() { return t('tutorials.firstModel.addEdge.title'); },
        get text() { return t('tutorials.firstModel.addEdge.text', { sourceName: firstModelValues.source.name, targetName: firstModelValues.target.name }); },
        target: (ui) => {
            if (ui.endpointPick === 'source') return labelOf(ui, firstModelValues.source);
            if (ui.endpointPick === 'target') return labelOf(ui, firstModelValues.target);
            return '#addButton';
        },
        fill: 'connectNodes', skip: 'connectNodes',
        done: ({ document }) => edgesBetweenNodes(document).length >= 1
    },
    {
        id: 'equation',
        get title() { return t('tutorials.firstModel.equation.title'); },
        get text() { return t('tutorials.firstModel.equation.text', { targetName: firstModelValues.target.name, stateInSentence: firstModelValues.state.nameInSentence, stateSymbol: firstModelValues.state.symbol }); },
        target: '#edgeEditor', fill: 'edgeEquation', skip: 'edgeEquation',
        // Its part reads both ends, lands on the block, and is valid: k is a parameter (its MathJSON is there only then).
        done: ({ document }) => edgesBetweenNodes(document).some((edge) => /source/.test(edge.equation ?? '') && /target/.test(edge.equation ?? '') && edge.equationModel?.output?.role === 'target' && edge.equationModel?.mathJson != null && movesHeatAsAsked(edge.equationModel.mathJson))
    },
    {
        id: 'run',
        get title() { return t('tutorials.firstModel.run.title'); },
        get text() { return t('tutorials.firstModel.run.text', { runSeconds: firstModelValues.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), fill: 'runTime', skip: 'runModel', runSeconds: firstModelValues.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'plotBlock',
        get title() { return t('tutorials.firstModel.plotBlock.title'); },
        get text() { return t('tutorials.firstModel.plotBlock.text', { targetName: firstModelValues.target.name, stateInSentence: firstModelValues.state.nameInSentence }); },
        // Its node, for the skip, by either name (src/renderer/renderer.mjs's plotNode): looked up when used, in the language then in use.
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : labelOf(ui, firstModelValues.target)), skip: 'plotNode',
        get node() { return firstModelValues.target.name; }, get nodeNames() { return firstModelNames(firstModelValues.target); },
        done: ({ ui }) => firstModelNames(firstModelValues.target).some((name) => ui.plotsSeen.includes(name))
    },
    {
        id: 'results',
        get title() { return t('tutorials.firstModel.results.title'); },
        get text() { return t('tutorials.firstModel.results.text', { targetName: firstModelValues.target.name, targetTemperature: firstModelValues.target.temperature, stateUnit: firstModelValues.state.unit, sourceTemperature: firstModelValues.source.temperature }); },
        target: '#resultTimeline', skip: 'moveTimeline',
        done: ({ ui }) => ui.timelineMoved
    },
    {
        // The other way to build: describing a model in words. The panel opens when the tour ends, finished or left.
        id: 'assistant',
        get title() { return t('tutorials.firstModel.assistant.title'); },
        get text() { return t('tutorials.firstModel.assistant.text'); },
        target: '#assistantButton', advance: 'next', get nextLabel() { return t('tutorials.firstModel.assistant.next'); }, done: () => false
    },
    {
        id: 'finish',
        get title() { return t('tutorials.firstModel.finish.title'); },
        get text() { return t('tutorials.firstModel.finish.text'); },
        get desktopText() { return t('tutorials.firstModel.finish.desktop'); },
        get webText() { return t('tutorials.firstModel.finish.web'); },
        advance: 'next', get nextLabel() { return t('tutorials.firstModel.finish.next'); }, bonus: true, done: () => false
    }
]);

export const firstModel = Object.freeze({
    id: 'firstModel',
    get title() { return t('tutorials.firstModel.title'); },
    get summary() { return t('tutorials.firstModel.summary'); },
    minutes: 3,
    area: 'start',
    tags: ['tour', 'node', 'relationship', 'edge', 'equation', 'run', 'timeline', 'plot', 'beginner', 'first'],
    start: { from: 'empty', fileName: 'First model.kjt' },
    editions: ['desktop', 'web'],
    steps
});
