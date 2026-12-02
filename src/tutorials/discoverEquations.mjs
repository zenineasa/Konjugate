/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Discover equations from data" (docs/proposals/tutorials.md), from an empty canvas: causal inference reads a recording of a heated room
// (examples/heatingRecord.csv, written by scripts/generateHeatingRecord.mjs: the temperature outside, the heater's power and the room's
// temperature, every 10 minutes for two days), finds which columns drive which, and turns what it finds into nodes and relationships with
// fitted equations. In that recording the room follows both the weather and the heater a reading later, and the two causes are unrelated:
// the engine finds exactly outdoorTemperature -> roomTemperature and heaterPower -> roomTemperature, both lagged, and nothing else.

import { t } from '../i18n.mjs';

export const discoverEquationsValues = Object.freeze({
    recording: 'heatingRecord.csv',
    columns: ['outdoorTemperature', 'heaterPower', 'roomTemperature']
});
const values = discoverEquationsValues;

// The recording's columns are in the model as nodes, joined by relationships: what Import selected leaves.
const imported = (document) => (document?.nodes ?? []).length >= values.columns.length && (document?.edges ?? []).length >= 2;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.discoverEquations.welcome.title'); },
        get text() { return t('tutorials.discoverEquations.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.discoverEquations.welcome.next'); }, done: () => true
    },
    {
        id: 'openInference',
        get title() { return t('tutorials.discoverEquations.openInference.title'); },
        get text() { return t('tutorials.discoverEquations.openInference.text'); },
        target: '#causalInferenceButton', skip: 'openInference',
        done: ({ document, ui }) => ui.inferenceOpen || imported(document)
    },
    {
        id: 'addData',
        get title() { return t('tutorials.discoverEquations.addData.title'); },
        get text() { return t('tutorials.discoverEquations.addData.text'); },
        link: { get label() { return t('tutorials.discoverEquations.addData.link', { recording: values.recording }); }, action: 'downloadTutorialData' },
        target: '#causalInferenceFileChooser', skip: 'loadInferenceData',
        done: ({ document, ui }) => ui.inferenceLoaded || ui.inferenceCandidates || imported(document)
    },
    {
        id: 'runInference',
        get title() { return t('tutorials.discoverEquations.runInference.title'); },
        get text() { return t('tutorials.discoverEquations.runInference.text'); },
        target: '#runCausalInference', skip: 'runInference',
        done: ({ document, ui }) => ui.inferenceCandidates || imported(document)
    },
    {
        id: 'import',
        get title() { return t('tutorials.discoverEquations.import.title'); },
        get text() { return t('tutorials.discoverEquations.import.text'); },
        target: '#commitCausalInference', skip: 'importInference',
        done: ({ document }) => imported(document)
    },
    {
        id: 'readEquation',
        get title() { return t('tutorials.discoverEquations.readEquation.title'); },
        get text() { return t('tutorials.discoverEquations.readEquation.text'); },
        target: (ui) => ui.anyRelationshipRow, skip: 'openAnyRelationship',
        done: ({ ui }) => ui.edgeEditorFor !== null
    },
    {
        id: 'finish',
        get title() { return t('tutorials.discoverEquations.finish.title'); },
        get text() { return t('tutorials.discoverEquations.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.discoverEquations.finish.next'); }, done: () => false
    }
]);

export const discoverEquations = Object.freeze({
    id: 'discoverEquations',
    get title() { return t('tutorials.discoverEquations.title'); },
    get summary() { return t('tutorials.discoverEquations.summary'); },
    minutes: 3,
    area: 'data',
    tags: ['causal inference', 'inference', 'discover', 'equations', 'data', 'recording', 'CSV', 'time series', 'regression', 'system identification', 'lagged', 'thermal'],
    start: { from: 'empty', fileName: 'Heated room.kjt' },
    data: [values.recording],
    editions: ['desktop', 'web'],
    steps
});
