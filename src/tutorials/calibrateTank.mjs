/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Calibrate a model against measured data" (docs/proposals/tutorials.md), starting from the Tank Calibration example: a water tank
// whose heat capacity and heat loss are guessed wrong, fitted to eight hours of measured temperatures with Parameter tuning, then run
// with the fitted values. The measurements ship beside the example (examples/tankCalibrationMeasured.csv); the card's "Save the
// measurements" link downloads it to the Downloads folder, and the person then chooses it in Parameter tuning as they would their own data
// ("Skip this step" loads it for them).

import { edgeParameterChanged } from './steps.mjs';
import { t } from '../i18n.mjs';

export const calibrateTankValues = Object.freeze({
    tank: 'Water tank',
    measurements: 'tankCalibrationMeasured.csv',
    runSeconds: 28800
});
const values = calibrateTankValues;

// Both fitted values are in the model (the capacitance is a shared parameter, which both relationships link to).
const fittedValuesIn = (document, start) => edgeParameterChanged(document, start, 'Ambient heat loss', 'heatLossCoefficient')
    && edgeParameterChanged(document, start, 'Heater input', 'waterThermalCapacitance');

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.calibrateTank.welcome.title'); },
        get text() { return t('tutorials.calibrateTank.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.calibrateTank.welcome.next'); }, done: () => true
    },
    {
        id: 'openTuning',
        get title() { return t('tutorials.calibrateTank.openTuning.title'); },
        get text() { return t('tutorials.calibrateTank.openTuning.text'); },
        target: '#parameterTuningButton', skip: 'openTuning',
        done: ({ document, start, ui }) => ui.tuningOpen || ui.tuningDataLoaded || ui.tuningFitted || fittedValuesIn(document, start)
    },
    {
        id: 'addData',
        get title() { return t('tutorials.calibrateTank.addData.title'); },
        get text() { return t('tutorials.calibrateTank.addData.text'); },
        link: { get label() { return t('tutorials.calibrateTank.addData.link'); }, action: 'downloadTutorialData' },
        target: '#parameterTuningFileChooser', skip: 'loadTutorialData',
        done: ({ document, start, ui }) => ui.tuningDataLoaded || ui.tuningFitted || fittedValuesIn(document, start)
    },
    {
        id: 'runFit',
        get title() { return t('tutorials.calibrateTank.runFit.title'); },
        get text() { return t('tutorials.calibrateTank.runFit.text'); },
        target: '#runParameterTuning', skip: 'runFit',
        done: ({ document, start, ui }) => ui.tuningFitted || fittedValuesIn(document, start)
    },
    {
        id: 'apply',
        get title() { return t('tutorials.calibrateTank.apply.title'); },
        get text() { return t('tutorials.calibrateTank.apply.text'); },
        target: '#commitParameterTuning', skip: 'applyFit',
        done: ({ document, start }) => fittedValuesIn(document, start)
    },
    {
        id: 'run',
        get title() { return t('tutorials.calibrateTank.run.title'); },
        get text() { return t('tutorials.calibrateTank.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ start, ui }) => fittedValuesIn(ui.runModel, start)
    },
    {
        id: 'plotTank',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.calibrateTank.plotTank.title'); },
        get text() { return t('tutorials.calibrateTank.plotTank.text', { tank: values.tank }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.tank)), skip: 'plotNode', node: values.tank,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.tank)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.calibrateTank.finish.title'); },
        get text() { return t('tutorials.calibrateTank.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.calibrateTank.finish.next'); }, done: () => false
    }
]);

export const calibrateTank = Object.freeze({
    id: 'calibrateTank',
    get title() { return t('tutorials.calibrateTank.title'); },
    get summary() { return t('tutorials.calibrateTank.summary'); },
    minutes: 4,
    area: 'tuning',
    tags: ['parameter tuning', 'tuning', 'calibrate', 'calibration', 'fit', 'fitting', 'measured data', 'measurements', 'CSV', 'optimise', 'thermal', 'tank'],
    start: { from: 'example', example: 'tankCalibration.kjt' },
    data: [values.measurements],
    editions: ['desktop', 'web'],
    steps
});
