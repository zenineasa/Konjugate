/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Tune a controller" (docs/proposals/tutorials.md), starting from the Position Controlled Joint example: run it, make the controller's
// gain larger, run it again and compare. The values were chosen by running the example: with the shipped gain of 5 the angle reaches 95 %
// of its 1.2 rad target after about 5.7 s without overshoot; with 10 it gets there in about 1.3 s, overshoots to about 1.28 rad and has
// settled by about 7 s; at 15 it overshoots to about 1.58 rad and takes most of 20 s to settle; at 20 the loop is unstable.

import { edgeParameterChanged } from './steps.mjs';
import { t } from '../i18n.mjs';

export const tuneControllerValues = Object.freeze({
    joint: 'Joint link',
    controller: 'Position control',
    gain: { symbol: 'gain', parameterId: 19, from: 5, to: 10 },
    runSeconds: 10
});
const values = tuneControllerValues;

const gainChanged = (document, start) => edgeParameterChanged(document, start, values.controller, values.gain.symbol);
const gainInput = `#edgeEditorParameters [data-parameter-id="${values.gain.parameterId}"] input[data-field="value"]`;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.tuneController.welcome.title'); },
        get text() { return t('tutorials.tuneController.welcome.text', { controller: values.controller }); },
        advance: 'next', get nextLabel() { return t('tutorials.tuneController.welcome.next'); }, done: () => true
    },
    {
        id: 'run',
        get title() { return t('tutorials.tuneController.run.title'); },
        get text() { return t('tutorials.tuneController.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'plotAngle',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.tuneController.plotAngle.title'); },
        get text() { return t('tutorials.tuneController.plotAngle.text', { joint: values.joint }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.joint)), skip: 'plotNode', node: values.joint,
        done: ({ ui }) => ui.plotsSeen.includes(values.joint)
    },
    {
        id: 'closeResults',
        get title() { return t('tutorials.tuneController.closeResults.title'); },
        get text() { return t('tutorials.tuneController.closeResults.text', { joint: values.joint }); },
        target: (ui) => (ui.closeResultsDialogOpen ? '#confirmCloseResults' : ui.openEditorClose ?? '#closeResults'), skip: 'closeResults',
        done: ({ document, start, ui }) => !ui.hasResult || gainChanged(document, start)
    },
    {
        id: 'openController',
        get title() { return t('tutorials.tuneController.openController.title'); },
        get text() { return t('tutorials.tuneController.openController.text', { controller: values.controller, joint: values.joint }); },
        target: (ui) => ui.relationshipRowOf(values.controller), skip: 'openRelationship', relationship: values.controller,
        done: ({ document, start, ui }) => ui.edgeEditorFor === values.controller || gainChanged(document, start)
    },
    {
        id: 'changeGain',
        get title() { return t('tutorials.tuneController.changeGain.title'); },
        get text() { return t('tutorials.tuneController.changeGain.text', { gainFrom: values.gain.from, gainTo: values.gain.to }); },
        target: (ui) => (ui.edgeEditorFor === values.controller ? ui.edgeEditorTab !== 'parameters' ? '#edgeEditor [data-editor-tab="parameters"]' : gainInput : ui.relationshipRowOf(values.controller)), skip: 'setParameter', relationship: values.controller, parameterId: values.gain.parameterId, value: values.gain.to,
        done: ({ document, start }) => gainChanged(document, start)
    },
    {
        id: 'rerun',
        get title() { return t('tutorials.tuneController.rerun.title'); },
        get text() { return t('tutorials.tuneController.rerun.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ start, ui }) => gainChanged(ui.runModel, start)
    },
    {
        id: 'compare',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.tuneController.compare.title'); },
        get text() { return t('tutorials.tuneController.compare.text', { joint: values.joint }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.joint)), skip: 'plotNode', node: values.joint,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.joint)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.tuneController.finish.title'); },
        get text() { return t('tutorials.tuneController.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.tuneController.finish.next'); }, done: () => false
    }
]);

export const tuneController = Object.freeze({
    id: 'tuneController',
    get title() { return t('tutorials.tuneController.title'); },
    get summary() { return t('tutorials.tuneController.summary'); },
    minutes: 4,
    area: 'control',
    tags: ['controller', 'control', 'gain', 'PID', 'feedback', 'setpoint', 'overshoot', 'stability', 'parameter', 'relationship editor', 'robotics', 'motor'],
    start: { from: 'example', example: 'positionControlledJoint.kjt' },
    editions: ['desktop', 'web'],
    steps
});
