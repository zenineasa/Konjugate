/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Run a live digital twin" (docs/proposals/tutorials.md), from an empty canvas: the Live twin window, its demonstration of a heated tank
// whose recording plays as if it were arriving now, the control room keeping the model in step with it, and the drift warning when the real
// tank (losing heat faster than the model says) falls out of step. The twin runs in a window of its own, in front of this one: a step whose
// work is there (`elsewhere: 'twin'`) is shown in that window too. Desktop only, as the live twin is.

import { t } from '../i18n.mjs';

export const liveTwinValues = Object.freeze({
    demonstration: 'drifting',
    tank: 'Water tank',
    moves: 3
});
const values = liveTwinValues;

const demonstrationOpen = (document, ui) => ui.demonstration && (document?.nodes ?? []).some((node) => node.name === values.tank);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.liveTwin.welcome.title'); },
        get text() { return t('tutorials.liveTwin.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.liveTwin.welcome.next'); }, done: () => true
    },
    {
        id: 'openTwin',
        get title() { return t('tutorials.liveTwin.openTwin.title'); },
        get text() { return t('tutorials.liveTwin.openTwin.text'); },
        target: '#liveTwinButton', skip: 'openTwin',
        done: ({ document, ui }) => ui.twinWindowShown || demonstrationOpen(document, ui)
    },
    {
        id: 'chooseDemo',
        get title() { return t('tutorials.liveTwin.chooseDemo.title'); },
        get text() { return t('tutorials.liveTwin.chooseDemo.text'); },
        elsewhere: 'twin', skip: 'startTwinDemo', variant: values.demonstration,
        twinTarget: { name: 'chooseDemo', variant: values.demonstration },
        done: ({ document, ui }) => ui.twinSawRunning || demonstrationOpen(document, ui)
    },
    {
        id: 'watch',
        get title() { return t('tutorials.liveTwin.watch.title'); },
        get text() { return t('tutorials.liveTwin.watch.text'); },
        elsewhere: 'twin', skip: 'waitForTwinMoves', moves: values.moves,
        twinTarget: { name: 'room' },
        done: ({ ui }) => ui.twinMovesSeen >= values.moves || ui.twinSawAlarm
    },
    {
        id: 'drift',
        get title() { return t('tutorials.liveTwin.drift.title'); },
        get text() { return t('tutorials.liveTwin.drift.text'); },
        elsewhere: 'twin', skip: 'waitForTwinAlarm',
        twinTarget: { name: 'drift' },
        done: ({ ui }) => ui.twinSawAlarm
    },
    {
        id: 'finish',
        get title() { return t('tutorials.liveTwin.finish.title'); },
        get text() { return t('tutorials.liveTwin.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.liveTwin.finish.next'); }, done: () => false
    }
]);

export const liveTwin = Object.freeze({
    id: 'liveTwin',
    get title() { return t('tutorials.liveTwin.title'); },
    get summary() { return t('tutorials.liveTwin.summary'); },
    minutes: 3,
    area: 'data',
    tags: ['live twin', 'digital twin', 'twin', 'control room', 'readings', 'sensor', 'data source', 'drift', 'warning', 'forecast', 'real time', 'demonstration', 'tank'],
    start: { from: 'empty', fileName: 'Live twin.kjt' },
    editions: ['desktop'],
    steps
});
