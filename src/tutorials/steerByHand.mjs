/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Steer a model by hand" (docs/proposals/tutorials.md), starting from the Position Controlled Joint example: two keys bound to the joint's
// live target angle in Settings › Controllers (W ramps it up, S down, the whole range in five seconds), an online run paced in real time,
// and the joint steered with the keys while it runs, every change recorded with the result. Bindings are the app's, kept across projects,
// which the closing card says. Steering needs a run that takes commands while it goes; the web edition's threaded build has one and its
// other build does not, so this tutorial is for the desktop app.

import { latch } from './latches.mjs';
import { onlineRunTarget } from './steps.mjs';
import { t } from '../i18n.mjs';

export const steerByHandValues = Object.freeze({
    joint: 'Joint link',
    setpoint: { name: 'Setpoint angle', symbol: 'setpointAngle', parameterId: 21 },
    keys: { up: 'KeyW', down: 'KeyS' },
    runSeconds: 20
});
const values = steerByHandValues;

const binding = (ui) => ui.bindings.find((entry) => entry.symbol === values.setpoint.symbol) ?? null;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.steerByHand.welcome.title'); },
        get text() { return t('tutorials.steerByHand.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.steerByHand.welcome.next'); }, done: () => true
    },
    {
        id: 'openControllers',
        get title() { return t('tutorials.steerByHand.openControllers.title'); },
        get text() { return t('tutorials.steerByHand.openControllers.text'); },
        target: (ui) => (ui.settingsOpen ? '[data-settings-target="controllers"]' : '#settingsButton'), skip: 'openControllers',
        done: ({ ui }) => ui.controllersShown || binding(ui) !== null
    },
    {
        id: 'bindKey',
        get title() { return t('tutorials.steerByHand.bindKey.title'); },
        get text() { return t('tutorials.steerByHand.bindKey.text', { setpointName: values.setpoint.name }); },
        // Built when the page opens, one row for each live parameter.
        target: () => `[data-bind-symbol="${values.setpoint.symbol}"]`, skip: 'bindKey', symbol: values.setpoint.symbol, parameterName: values.setpoint.name, key: values.keys.up,
        done: ({ ui }) => binding(ui) !== null
    },
    {
        id: 'addDownKey',
        get title() { return t('tutorials.steerByHand.addDownKey.title'); },
        get text() { return t('tutorials.steerByHand.addDownKey.text'); },
        target: () => `.controllerParameter[data-symbol="${values.setpoint.symbol}"] [data-change]`, skip: 'bindKeyPair', symbol: values.setpoint.symbol, parameterName: values.setpoint.name, keys: values.keys,
        done: ({ ui }) => binding(ui)?.type === 'keys'
    },
    {
        id: 'startRun',
        get title() { return t('tutorials.steerByHand.startRun.title'); },
        get text() { return t('tutorials.steerByHand.startRun.text', { runSeconds: values.runSeconds }); },
        target: (ui) => onlineRunTarget(ui, values.runSeconds), skip: 'startOnlineRun', runSeconds: values.runSeconds,
        // Kept once the run could be steered: a real-time run ends by itself, and that is not the step undone.
        done: latch(({ ui }) => ui.steerable || ui.steered.includes(values.setpoint.parameterId))
    },
    {
        id: 'steer',
        get title() { return t('tutorials.steerByHand.steer.title'); },
        get text() { return t('tutorials.steerByHand.steer.text'); },
        target: '#liveParameterButton', skip: 'steerWithKeys', key: values.keys.up,
        done: ({ ui }) => ui.steered.includes(values.setpoint.parameterId)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.steerByHand.plot.title'); },
        get text() { return t('tutorials.steerByHand.plot.text', { joint: values.joint }); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf(values.joint)), skip: 'plotNode', node: values.joint,
        done: ({ ui }) => ui.plotsSeenSinceRun.includes(values.joint)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.steerByHand.finish.title'); },
        get text() { return t('tutorials.steerByHand.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.steerByHand.finish.next'); }, done: () => false
    }
]);

export const steerByHand = Object.freeze({
    id: 'steerByHand',
    get title() { return t('tutorials.steerByHand.title'); },
    get summary() { return t('tutorials.steerByHand.summary'); },
    minutes: 4,
    area: 'control',
    tags: ['steer', 'keyboard', 'keys', 'gamepad', 'joystick', 'MIDI', 'controller', 'binding', 'live parameter', 'real time', 'online', 'human in the loop', 'setpoint'],
    start: { from: 'example', example: 'positionControlledJoint.kjt' },
    editions: ['desktop'],
    steps
});
