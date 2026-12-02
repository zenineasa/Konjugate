/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Drive with two joysticks" (docs/proposals/tutorials.md), starting from the Excavator example: two joysticks (or one gamepad's two
// sticks) connected, their four axes bound in Settings › Controllers to the excavator's four live commands in the usual operator layout
// (left joystick: swing left and right, stick forward and back; right joystick: boom forward and back, bucket left and right), an online
// run in real time, and a dig: the bucket's tip brought down to the ground and lifted above 3 m. Every movement of the sticks is recorded
// with the result. With no joystick at hand, skipping the first step binds four pairs of keys instead, and skipping the dig has the
// excavator do it by itself. Steering needs a run that takes commands while it goes, so this tutorial is for the desktop app.

import { latch } from './latches.mjs';
import { onlineRunTarget } from './steps.mjs';
import { t } from '../i18n.mjs';

export const driveWithJoysticksValues = Object.freeze({
    // Which joystick and axis drives which command (`move` says so, in the person's language): joystick 0 is the left one, 1 the right; axis 0 is left and right, 1 forward and back.
    // One gamepad stands for both joysticks: its left stick is axes 0 and 1, its right stick 2 and 3. In the model's order, which is the
    // order Settings › Controllers lists them in and Bind goes through them in.
    commands: [
        { symbol: 'swingCommand', name: 'Swing command', joystick: 0, axis: 0, get move() { return t('tutorials.driveWithJoysticks.value.move.swingCommand'); }, keys: { up: 'KeyD', down: 'KeyA' } },
        { symbol: 'boomCommand', name: 'Boom command', joystick: 1, axis: 1, get move() { return t('tutorials.driveWithJoysticks.value.move.boomCommand'); }, keys: { up: 'KeyK', down: 'KeyI' } },
        { symbol: 'stickCommand', name: 'Stick command', joystick: 0, axis: 1, get move() { return t('tutorials.driveWithJoysticks.value.move.stickCommand'); }, keys: { up: 'KeyS', down: 'KeyW' } },
        { symbol: 'bucketCommand', name: 'Bucket command', joystick: 1, axis: 0, get move() { return t('tutorials.driveWithJoysticks.value.move.bucketCommand'); }, keys: { up: 'KeyL', down: 'KeyJ' } }
    ],
    tip: 'Bucket tip',
    ground: 0,
    lift: 3,
    runSeconds: 90,
    // The add-on that draws the machine in 3D, and the first version that draws a node's parts at their true size.
    poseVisualizer: { prefix: 'konjugate.poseVisualizer', name: 'Pose Visualizer', since: '1.0.7' }
});
const values = driveWithJoysticksValues;
const pose = values.poseVisualizer;
// Whether a version ("1.0.10") is at least another ("1.0.7"), part by part.
const atLeast = (version, since) => {
    const parts = (text) => String(text ?? '').split('.').map((part) => Number.parseInt(part, 10) || 0);
    const [a, b] = [parts(version), parts(since)];
    for (let index = 0; index < Math.max(a.length, b.length); index += 1) if ((a[index] ?? 0) !== (b[index] ?? 0)) return (a[index] ?? 0) > (b[index] ?? 0);
    return true;
};

const bound = (ui, symbols) => symbols.every((symbol) => ui.bindings.some((binding) => binding.symbol === symbol));
const allBound = (ui) => bound(ui, values.commands.map((command) => command.symbol));
const nextUnbound = (ui) => values.commands.find((command) => !bound(ui, [command.symbol])) ?? null;
// The tip touched the ground, and after that was lifted above the lift height.
const dug = (ui) => {
    const heights = ui.resultSeries(values.tip, 'height');
    const touched = heights.findIndex((height) => height <= values.ground);
    return touched >= 0 && heights.slice(touched).some((height) => height >= values.lift);
};

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.driveWithJoysticks.welcome.title'); },
        get text() { return t('tutorials.driveWithJoysticks.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.driveWithJoysticks.welcome.next'); }, done: () => true
    },
    {
        id: 'connect',
        get title() { return t('tutorials.driveWithJoysticks.connect.title'); },
        get text() { return t('tutorials.driveWithJoysticks.connect.text'); },
        target: (ui) => (ui.controllersShown ? '#controllerDevices' : ui.settingsOpen ? '[data-settings-target="controllers"]' : '#settingsButton'),
        status: (ui) => (ui.gamepadNames.length
            ? `Konjugate sees ${ui.gamepadNames.length === 1 ? 'one controller' : `${ui.gamepadNames.length} controllers`} (${ui.gamepadNames.join(', ')}), with ${ui.gamepadAxes} ${ui.gamepadAxes === 1 ? 'axis' : 'axes'} in all${ui.gamepadAxes >= 4 ? '.' : ui.controllersNotSeen?.length ? `: four are needed, and ${ui.controllersNotSeen.join(' and ')} is connected too, so press one of its buttons.` : ': four are needed, so connect the second joystick.'}`
            : ui.controllersNotSeen?.length
                ? `This computer has ${ui.controllersNotSeen.join(' and ')} connected: press one of its buttons while Konjugate is in front.`
                : 'Konjugate sees no joystick or gamepad yet.'),
        link: { get label() { return t('tutorials.driveWithJoysticks.connect.link'); }, action: 'showControllerHelp' },
        skip: 'bindKeyboardFallback', commands: values.commands,
        // Four axes in all: two joysticks, or one gamepad with two sticks.
        done: ({ ui }) => ui.gamepadAxes >= 4 || allBound(ui)
    },
    {
        id: 'bind',
        get title() { return t('tutorials.driveWithJoysticks.bind.title'); },
        get text() { return t('tutorials.driveWithJoysticks.bind.text'); },
        target: (ui) => {
            const next = nextUnbound(ui);
            if (!ui.controllersShown) return ui.settingsOpen ? '[data-settings-target="controllers"]' : '#settingsButton';
            if (!next) return '#controllerParameters';
            return ui.controllerListeningFor === next.symbol ? `.controllerParameter[data-symbol="${next.symbol}"]` : `[data-bind-symbol="${next.symbol}"]`;
        },
        status: (ui) => {
            const next = nextUnbound(ui);
            if (!next) return '';
            const done = values.commands.filter((command) => bound(ui, [command.symbol])).length;
            const progress = done ? t('tutorials.driveWithJoysticks.bind.status.progress', { done, count: values.commands.length }) : '';
            return progress + (ui.controllerListeningFor === next.symbol
                ? t('tutorials.driveWithJoysticks.bind.status.listening', { name: next.name, move: next.move })
                : t('tutorials.driveWithJoysticks.bind.status.next', { name: next.name, move: next.move }));
        },
        skip: 'bindJoystickAxes', commands: values.commands,
        done: ({ ui }) => allBound(ui)
    },
    {
        id: 'startRun',
        get title() { return t('tutorials.driveWithJoysticks.startRun.title'); },
        get text() { return t('tutorials.driveWithJoysticks.startRun.text', { runSeconds: values.runSeconds }); },
        target: (ui) => onlineRunTarget(ui, values.runSeconds), skip: 'startOnlineRun', runSeconds: values.runSeconds,
        // Kept once the run could be steered: a real-time run ends by itself, and that is not the step undone.
        done: latch(({ ui }) => ui.steerable || dug(ui))
    },
    {
        id: 'watch3d',
        get title() { return t('tutorials.driveWithJoysticks.watch3d.title'); },
        get text() { return t('tutorials.driveWithJoysticks.watch3d.text', { poseName: pose.name }); },
        target: (ui) => (ui.addonActive(pose.prefix) ? ui.addonButtonOf(pose.prefix) : '#extensionsButton'),
        status: (ui) => {
            // An older version opens, but finds no bodies on Machine pose: that is said first, opened or not.
            const version = ui.installedVersion(pose.prefix);
            if (ui.addonActive(pose.prefix) && version && !atLeast(version, pose.since)) return `${pose.name} ${version} is installed, and only ${pose.since} or later draws the machine's parts: its window stays empty. Update it from Extensions › Installed after this tutorial.`;
            if (ui.addonsOpened.includes(pose.prefix)) return 'Open. It follows the run as it goes, and the joysticks keep driving while its window is in front: drag in its view to look around, or press Fit in its corner to frame the whole machine. Press Next to dig.';
            if (ui.addonActive(pose.prefix)) return 'Press Pose (◈) on the left rail.';
            if (ui.installed.includes(pose.prefix)) return `${pose.name} is installed and starts when Konjugate restarts. Restart after this tutorial; a restart now would end the run.`;
            return `${pose.name} is not installed. It is free in Extensions › Discover (it needs the internet, and a restart, so install it after this tutorial). Press Next to carry on without it.`;
        },
        fill: 'openPoseVisualizer', get fillLabel() { return t('tutorials.driveWithJoysticks.watch3d.fill'); }, prefix: pose.prefix,
        advance: 'next', done: () => true
    },
    {
        id: 'dig',
        get title() { return t('tutorials.driveWithJoysticks.dig.title'); },
        get text() { return t('tutorials.driveWithJoysticks.dig.text', { tip: values.tip, lift: values.lift }); },
        target: (ui) => ui.labelOf(values.tip), skip: 'digByItself', dig: { ground: values.ground, lift: values.lift },
        done: ({ ui }) => dug(ui)
    },
    {
        id: 'record',
        get title() { return t('tutorials.driveWithJoysticks.record.title'); },
        get text() { return t('tutorials.driveWithJoysticks.record.text'); },
        advance: 'next', done: () => true
    },
    {
        id: 'finish',
        get title() { return t('tutorials.driveWithJoysticks.finish.title'); },
        get text() { return t('tutorials.driveWithJoysticks.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.driveWithJoysticks.finish.next'); }, done: () => false
    }
]);

export const driveWithJoysticks = Object.freeze({
    id: 'driveWithJoysticks',
    get title() { return t('tutorials.driveWithJoysticks.title'); },
    get summary() { return t('tutorials.driveWithJoysticks.summary'); },
    minutes: 5,
    area: 'control',
    tags: ['joystick', 'joysticks', 'gamepad', 'controller', 'analog', 'axis', 'sticks', 'keyboard', 'binding', 'steer', 'excavator', 'real time', 'human in the loop', 'operator', '3d', 'pose', 'pose visualizer', 'add-on'],
    start: { from: 'example', example: 'excavator.kjt' },
    editions: ['desktop'],
    inputDevices: true,
    steps
});
