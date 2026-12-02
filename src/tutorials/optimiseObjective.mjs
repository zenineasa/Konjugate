/* Copyright © 2026 Zenin Easa Panthakkalakath */


import { t } from '../i18n.mjs';
// "Optimise towards a goal" (docs/proposals/tutorials.md), starting from the Tank Calibration example: Parameter tuning searching for the
// parameter values that maximise a number from the run (the water's final temperature) instead of matching data, then the same search
// held to a limit (the water may never pass 340 K). Left alone, the search would drive both parameters to their lower bounds, since a
// smaller thermal mass warms faster and a smaller loss coefficient leaks less heat; but the example's guessed values already take the
// water to about 355 K, past the limit, so the search raises both (a larger heat capacity, a larger heat loss) until the hottest the water
// gets is the limit, and ends inside it: with this example and these settings, 362,649 J/K and 14.93 W/K, the water at 339.97 K.

export const optimiseObjectiveValues = Object.freeze({
    state: 'Water tank · Water temperature',
    // The name the objective editor gives that state (src/renderer/tuningObjective.mjs: node name and state symbol, camel-cased).
    stateName: 'waterTankTankTemperature',
    runSeconds: 28800,
    timeStep: 600,
    limit: 340
});
const values = optimiseObjectiveValues;

// Once a search has run on an objective, the steps that set it up are done, whatever the card shows after (it resets when closed).
const searched = (ui) => ui.objectiveSearched;
const objectiveIsFinal = (ui) => ui.objectiveValid && ui.objectiveLatex.includes('lim') && ui.objectiveLatex.includes(values.stateName);
const limitHeld = (ui) => ui.objectiveLimits.some((limit) => limit.latex.includes('max') && limit.latex.includes(values.stateName)
    && limit.relation === '<=' && Number(limit.limit) === values.limit);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.optimiseObjective.welcome.title'); },
        get text() { return t('tutorials.optimiseObjective.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.optimiseObjective.welcome.next'); }, done: () => true
    },
    {
        id: 'openTuning',
        get title() { return t('tutorials.optimiseObjective.openTuning.title'); },
        get text() { return t('tutorials.optimiseObjective.openTuning.text'); },
        target: '#parameterTuningButton', skip: 'openTuning',
        done: ({ ui }) => ui.tuningOpen || searched(ui)
    },
    {
        id: 'chooseObjective',
        get title() { return t('tutorials.optimiseObjective.chooseObjective.title'); },
        get text() { return t('tutorials.optimiseObjective.chooseObjective.text'); },
        target: '#parameterTuningGoalObjective', skip: 'chooseObjective',
        done: ({ ui }) => ui.tuningGoal === 'objective' || searched(ui)
    },
    {
        id: 'writeObjective',
        get title() { return t('tutorials.optimiseObjective.writeObjective.title'); },
        get text() { return t('tutorials.optimiseObjective.writeObjective.text', { state: values.state }); },
        target: '#parameterTuningSummaryButtons', skip: 'writeFinalObjective', state: values.state,
        done: ({ ui }) => objectiveIsFinal(ui) || searched(ui)
    },
    {
        id: 'setGoal',
        get title() { return t('tutorials.optimiseObjective.setGoal.title'); },
        get text() { return t('tutorials.optimiseObjective.setGoal.text', { runSeconds: values.runSeconds, timeStep: values.timeStep }); },
        target: '#parameterTuningDirection', skip: 'setObjectiveGoal', direction: 'maximise', runSeconds: values.runSeconds, timeStep: values.timeStep,
        done: ({ ui }) => (ui.objectiveDirection === 'maximise' && ui.objectiveRunTime === values.runSeconds && ui.objectiveTimeStep === values.timeStep) || searched(ui)
    },
    {
        id: 'addLimit',
        get title() { return t('tutorials.optimiseObjective.addLimit.title'); },
        get text() { return t('tutorials.optimiseObjective.addLimit.text', { state: values.state, limit: values.limit }); },
        target: '#addParameterTuningConstraint', skip: 'addObjectiveLimit', state: values.state, limit: values.limit,
        done: ({ ui }) => limitHeld(ui) || searched(ui)
    },
    {
        id: 'runSearch',
        get title() { return t('tutorials.optimiseObjective.runSearch.title'); },
        get text() { return t('tutorials.optimiseObjective.runSearch.text'); },
        target: '#runParameterTuning', skip: 'runFit',
        done: ({ ui }) => searched(ui)
    },
    {
        id: 'review',
        get title() { return t('tutorials.optimiseObjective.review.title'); },
        get text() { return t('tutorials.optimiseObjective.review.text', { limit: values.limit }); },
        advance: 'next', done: () => true
    },
    {
        id: 'finish',
        get title() { return t('tutorials.optimiseObjective.finish.title'); },
        get text() { return t('tutorials.optimiseObjective.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.optimiseObjective.finish.next'); }, done: () => false
    }
]);

export const optimiseObjective = Object.freeze({
    id: 'optimiseObjective',
    get title() { return t('tutorials.optimiseObjective.title'); },
    get summary() { return t('tutorials.optimiseObjective.summary'); },
    minutes: 4,
    area: 'tuning',
    tags: ['objective', 'optimise', 'optimize', 'optimisation', 'maximise', 'minimise', 'goal', 'limit', 'constraint', 'design', 'parameter tuning', 'search', 'thermal', 'tank'],
    start: { from: 'example', example: 'tankCalibration.kjt' },
    editions: ['desktop', 'web'],
    steps
});
