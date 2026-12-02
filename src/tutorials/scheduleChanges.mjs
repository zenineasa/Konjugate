/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Schedule changes during a run" (docs/proposals/tutorials.md), starting from the Position Controlled Joint example: an online run in real
// time, its live controls, a sine wave set on the joint's target angle while it runs (0.5 rad either side of it, one swing every five
// seconds), the run's record of changes, and the run repeated from that record, the wave at the same steps and the same result. Repeating
// forks the run from its start, which needs the engine's checkpoints, so this tutorial is for the desktop app.

import { latch } from './latches.mjs';
import { onlineRunTarget } from './steps.mjs';
import { t } from '../i18n.mjs';

export const scheduleChangesValues = Object.freeze({
    joint: 'Joint link',
    setpoint: { name: 'Setpoint angle', parameterId: 21 },
    wave: { shape: 'waveform:sine', amplitude: 0.5, frequency: 0.2 },
    runSeconds: 15
});
const values = scheduleChangesValues;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.scheduleChanges.welcome.title'); },
        get text() { return t('tutorials.scheduleChanges.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.scheduleChanges.welcome.next'); }, done: () => true
    },
    {
        id: 'startRun',
        get title() { return t('tutorials.scheduleChanges.startRun.title'); },
        get text() { return t('tutorials.scheduleChanges.startRun.text', { runSeconds: values.runSeconds }); },
        target: (ui) => onlineRunTarget(ui, values.runSeconds), skip: 'startOnlineRun', runSeconds: values.runSeconds,
        // Kept once the run could be steered: a real-time run ends by itself, and that is not the step undone.
        done: latch(({ ui }) => ui.steerable || ui.waveformScheduled)
    },
    {
        id: 'openControls',
        get title() { return t('tutorials.scheduleChanges.openControls.title'); },
        get text() { return t('tutorials.scheduleChanges.openControls.text'); },
        target: '#liveParameterButton', skip: 'openLiveControls',
        done: ({ ui }) => ui.liveControlsOpen || ui.waveformScheduled
    },
    {
        id: 'wave',
        get title() { return t('tutorials.scheduleChanges.wave.title'); },
        get text() { return t('tutorials.scheduleChanges.wave.text', { setpointName: values.setpoint.name, waveAmplitude: values.wave.amplitude, waveFrequency: values.wave.frequency, wavePeriod: 1 / values.wave.frequency }); },
        target: (ui) => ui.liveControlsRowOf(values.setpoint.parameterId), skip: 'startWaveform', parameterId: values.setpoint.parameterId, wave: values.wave,
        done: ({ ui }) => ui.waveformScheduled
    },
    {
        id: 'changes',
        // The record is read: once the run has ended, the card waits for Next.
        waitForNext: true,
        get title() { return t('tutorials.scheduleChanges.changes.title'); },
        get text() { return t('tutorials.scheduleChanges.changes.text'); },
        target: '#controlHistoryButton', skip: 'openChanges',
        status: (ui) => (ui.simulationRunning ? t('tutorials.scheduleChanges.changes.status') : ''),
        // Read once the run has ended, with the record on screen: it opens by itself mid-run, when the wave starts.
        done: ({ ui }) => (ui.changesShown && !ui.simulationRunning) || ui.repeated
    },
    {
        id: 'repeat',
        get title() { return t('tutorials.scheduleChanges.repeat.title'); },
        get text() { return t('tutorials.scheduleChanges.repeat.text'); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#repeatFromRecord'), skip: 'repeatFromRecord',
        done: ({ ui }) => ui.repeated
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.scheduleChanges.plot.title'); },
        get text() { return t('tutorials.scheduleChanges.plot.text', { joint: values.joint }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.joint)), skip: 'plotNode', node: values.joint,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.joint)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.scheduleChanges.finish.title'); },
        get text() { return t('tutorials.scheduleChanges.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.scheduleChanges.finish.next'); }, done: () => false
    }
]);

export const scheduleChanges = Object.freeze({
    id: 'scheduleChanges',
    get title() { return t('tutorials.scheduleChanges.title'); },
    get summary() { return t('tutorials.scheduleChanges.summary'); },
    minutes: 4,
    area: 'control',
    tags: ['schedule', 'waveform', 'sine', 'ramp', 'step', 'pulse', 'noise', 'live controls', 'record', 'repeat', 'changes', 'real time', 'online', 'setpoint'],
    start: { from: 'example', example: 'positionControlledJoint.kjt' },
    editions: ['desktop'],
    steps
});
