/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Replay a lab's data log" (docs/proposals/tutorials.md), starting from the lab vessel's model beside the examples
// (examples/dataSources/labVessel.kjt): an invented lab trial's log as its own logger wrote it (examples/dataSources/labVesselLog.csv,
// written by labVessel.py with its default seed: semicolons and decimal commas, local time, °C, the heater in %, the valve as OPEN and
// CLOSED), described column by column in Parameter tuning, replayed through the model with its first guesses, calibrated on the first
// three and a half hours, and checked on the next hour and a half, which it was not calibrated on. The calibration finds the vessel's
// 501,600 J/K and 15 W/K, which the log was made with. The whole log can then be run as a live twin from the card (desktop).

import { t } from '../i18n.mjs';

export const replayLogValues = Object.freeze({
    log: 'dataSources/labVesselLog.csv',
    zone: 'Europe/Berlin',
    columns: [
        { column: 'TC1 (°C)', use: 'output', fields: { name: 'waterTemperature', unit: 'K', offset: '273.15' } },
        { column: 'Heizung (%)', use: 'input', fields: { name: 'heaterPower', unit: 'W', scale: '30' } },
        { column: 'Ventil', use: 'input', fields: { name: 'inflowRate', unit: 'kg/s', values: 'OPEN=0.015, CLOSED=0' } },
        { column: 'Raum (°C)', use: 'input', fields: { name: 'roomTemperature', unit: 'K', offset: '273.15' } }
    ],
    timeStep: 5,
    calibrateTo: 3.5,
    checkFrom: 3.5,
    checkTo: 5,
    capacitance: { id: 43, from: 418000 },
    heatLoss: { id: 44, from: 25 }
});
const values = replayLogValues;

const sharedValue = (document, id) => Number((document?.sharedParameters ?? []).find((parameter) => parameter.id === id)?.value);
const calibrated = (document) => sharedValue(document, values.capacitance.id) !== values.capacitance.from && sharedValue(document, values.heatLoss.id) !== values.heatLoss.from;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.replayLog.welcome.title'); },
        get text() { return t('tutorials.replayLog.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.replayLog.welcome.next'); }, done: () => true
    },
    {
        id: 'openReplay',
        get title() { return t('tutorials.replayLog.openReplay.title'); },
        get text() { return t('tutorials.replayLog.openReplay.text'); },
        target: (ui) => (ui.tuningOpen ? '#parameterTuningGoalReplay' : '#parameterTuningButton'), skip: 'openReplay',
        done: ({ document, start, ui }) => ui.tuningGoal === 'replay' || ui.loggerOffered || ui.replayRead || calibrated(document)
    },
    {
        id: 'addLog',
        get title() { return t('tutorials.replayLog.addLog.title'); },
        get text() { return t('tutorials.replayLog.addLog.text'); },
        link: { get label() { return t('tutorials.replayLog.addLog.link'); }, action: 'downloadTutorialData' },
        target: '#parameterTuningFileChooser', skip: 'loadReplayLog',
        done: ({ document, ui }) => ui.loggerOffered || ui.replayRead || calibrated(document)
    },
    {
        id: 'describe',
        get title() { return t('tutorials.replayLog.describe.title'); },
        get text() { return t('tutorials.replayLog.describe.text', { zone: values.zone }); },
        target: (ui) => (ui.loggerOffered ? '#loggerColumns' : '#parameterTuningFileChooser'), skip: 'describeLogger', zone: values.zone, columns: values.columns,
        done: ({ document, ui }) => ui.replayRead || calibrated(document)
    },
    {
        id: 'replay',
        get title() { return t('tutorials.replayLog.replay.title'); },
        get text() { return t('tutorials.replayLog.replay.text', { timeStep: values.timeStep, calibrateTo: values.calibrateTo }); },
        target: '#runParameterTuningReplay', skip: 'replayStretch', timeStep: values.timeStep, from: '', to: values.calibrateTo,
        done: ({ document, ui }) => ui.replayed || calibrated(document)
    },
    {
        id: 'calibrate',
        get title() { return t('tutorials.replayLog.calibrate.title'); },
        get text() { return t('tutorials.replayLog.calibrate.text', { calibrateTo: values.calibrateTo }); },
        target: (ui) => (ui.calibrateApplyShown ? '#replayCalibrateApply' : '#replayCalibrateRun'), skip: 'calibrateStretch', to: values.calibrateTo,
        done: ({ document }) => calibrated(document)
    },
    {
        id: 'check',
        get title() { return t('tutorials.replayLog.check.title'); },
        get text() { return t('tutorials.replayLog.check.text', { checkFrom: values.checkFrom, checkTo: values.checkTo }); },
        target: '#runParameterTuningReplay', skip: 'replayStretch', timeStep: values.timeStep, from: values.checkFrom, to: values.checkTo,
        done: ({ ui }) => ui.replayFrom === values.checkFrom && ui.replayInStep
    },
    {
        id: 'finish',
        get title() { return t('tutorials.replayLog.finish.title'); },
        get text() { return t('tutorials.replayLog.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.replayLog.finish.next'); }, done: () => false
    }
]);

export const replayLog = Object.freeze({
    id: 'replayLog',
    get title() { return t('tutorials.replayLog.title'); },
    get summary() { return t('tutorials.replayLog.summary'); },
    minutes: 6,
    area: 'data',
    tags: ['replay', 'data log', 'logger', 'CSV', 'calibrate', 'calibration', 'validation', 'lab', 'experiment', 'time zone', 'units', 'measured data', 'parameter tuning'],
    start: { from: 'example', example: 'dataSources/labVessel.kjt' },
    data: [values.log],
    editions: ['desktop', 'web'],
    steps
});
