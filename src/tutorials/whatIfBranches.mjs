/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Ask what if, with branches" (docs/proposals/tutorials.md), starting from the Position Controlled Joint example: a run, then a fork from
// 4 s of it in which the joint's target angle is changed, run on from the state the first run had reached there, and the two compared on one
// plot. Forking reads the engine's checkpoints, which the web edition's engine does not keep, so this tutorial is for the desktop app.

import { t } from '../i18n.mjs';

export const whatIfBranchesValues = Object.freeze({
    joint: 'Joint link',
    setpoint: { name: 'Setpoint angle', parameterId: 21, from: 1.2, to: -0.5 },
    forkSeconds: 4,
    runSeconds: 10
});
const values = whatIfBranchesValues;

// A fork that has run, with the target angle changed in it.
const forked = (ui) => ui.forks.some((fork) => fork.finished && fork.values.includes(values.setpoint.to));

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.whatIfBranches.welcome.title'); },
        get text() { return t('tutorials.whatIfBranches.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.whatIfBranches.welcome.next'); }, done: () => true
    },
    {
        id: 'run',
        get title() { return t('tutorials.whatIfBranches.run.title'); },
        get text() { return t('tutorials.whatIfBranches.run.text', { runSeconds: values.runSeconds, setpointFrom: values.setpoint.from }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'scrub',
        get title() { return t('tutorials.whatIfBranches.scrub.title', { forkSeconds: values.forkSeconds }); },
        get text() { return t('tutorials.whatIfBranches.scrub.text', { forkSeconds: values.forkSeconds }); },
        target: '#resultTimeline', skip: 'moveTimelineTo', seconds: values.forkSeconds,
        done: ({ ui }) => Math.abs(ui.timelineTime - values.forkSeconds) <= 0.25 || ui.forkPanelOpen || ui.forks.length > 0
    },
    {
        id: 'fork',
        get title() { return t('tutorials.whatIfBranches.fork.title'); },
        get text() { return t('tutorials.whatIfBranches.fork.text', { forkSeconds: values.forkSeconds }); },
        target: (ui) => (ui.branchesPanelOpen ? '#forkHereButton' : '#branchesButton'), skip: 'openFork',
        done: ({ ui }) => ui.forkPanelOpen || ui.runDialogOpen || ui.forks.length > 0
    },
    {
        id: 'changeTarget',
        get title() { return t('tutorials.whatIfBranches.changeTarget.title'); },
        get text() { return t('tutorials.whatIfBranches.changeTarget.text', { setpointName: values.setpoint.name, setpointTo: values.setpoint.to, runSeconds: values.runSeconds, forkSeconds: values.forkSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : ui.forkPanelOpen ? '#forkParameterRows' : '#branchesButton'),
        skip: 'runFork', parameterName: values.setpoint.name, value: values.setpoint.to, runSeconds: values.runSeconds, seconds: values.forkSeconds,
        done: ({ ui }) => forked(ui)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.whatIfBranches.plot.title'); },
        get text() { return t('tutorials.whatIfBranches.plot.text', { joint: values.joint, forkSeconds: values.forkSeconds, setpointTo: values.setpoint.to }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.joint)), skip: 'plotNode', node: values.joint,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.joint) || ui.comparing
    },
    {
        id: 'compare',
        get title() { return t('tutorials.whatIfBranches.compare.title'); },
        get text() { return t('tutorials.whatIfBranches.compare.text'); },
        target: (ui) => (ui.branchesPanelOpen ? '#branchTree' : '#branchesButton'), skip: 'compareBaseline',
        done: ({ ui }) => ui.comparing
    },
    {
        id: 'finish',
        get title() { return t('tutorials.whatIfBranches.finish.title'); },
        get text() { return t('tutorials.whatIfBranches.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.whatIfBranches.finish.next'); }, done: () => false
    }
]);

export const whatIfBranches = Object.freeze({
    id: 'whatIfBranches',
    get title() { return t('tutorials.whatIfBranches.title'); },
    get summary() { return t('tutorials.whatIfBranches.summary'); },
    minutes: 4,
    area: 'results',
    tags: ['branches', 'branch', 'fork', 'what if', 'scenario', 'compare', 'timeline', 'checkpoint', 'results', 'controller', 'setpoint', 'live parameter'],
    start: { from: 'example', example: 'positionControlledJoint.kjt' },
    editions: ['desktop'],
    steps
});
