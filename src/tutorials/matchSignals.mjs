/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Match your signals to the model" (docs/proposals/tutorials.md), from an empty canvas: the live twin's demonstration "A plant's names",
// the heated tank's readings as a plant's logger keeps them (instrument tags like TK1_TT101_PV, in °C and kW), which the twin's setup
// matches to the model's states by what they measure and converts to the model's units, and which, unlike the other demonstrations, it
// leaves on the mapping for the person to review. Desktop only, as the live twin is.

import { t } from '../i18n.mjs';

export const matchSignalsValues = Object.freeze({ demonstration: 'plant', tank: 'Water tank' });
const values = matchSignalsValues;

const demonstrationOpen = (document, ui) => ui.demonstration && (document?.nodes ?? []).some((node) => node.name === values.tank);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.matchSignals.welcome.title'); },
        get text() { return t('tutorials.matchSignals.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.matchSignals.welcome.next'); }, done: () => true
    },
    {
        id: 'openTwin',
        get title() { return t('tutorials.matchSignals.openTwin.title'); },
        get text() { return t('tutorials.matchSignals.openTwin.text'); },
        target: '#liveTwinButton', skip: 'openTwin',
        done: ({ document, ui }) => ui.twinWindowShown || demonstrationOpen(document, ui)
    },
    {
        id: 'chooseDemo',
        get title() { return t('tutorials.matchSignals.chooseDemo.title'); },
        get text() { return t('tutorials.matchSignals.chooseDemo.text'); },
        elsewhere: 'twin', skip: 'startTwinDemo', variant: values.demonstration, waitFor: 'model',
        twinTarget: { name: 'chooseDemo', variant: values.demonstration },
        done: ({ document, ui }) => demonstrationOpen(document, ui)
    },
    {
        id: 'review',
        get title() { return t('tutorials.matchSignals.review.title'); },
        get text() { return t('tutorials.matchSignals.review.text'); },
        elsewhere: 'twin', skip: 'useTwinSuggestions',
        twinTarget: { name: 'review' },
        done: ({ ui }) => ui.twinSawRunning
    },
    {
        id: 'room',
        get title() { return t('tutorials.matchSignals.room.title'); },
        get text() { return t('tutorials.matchSignals.room.text'); },
        elsewhere: 'twin', skip: 'waitForTwinMoves', moves: 2,
        twinTarget: { name: 'room' },
        done: ({ ui }) => ui.twinMovesSeen >= 2
    },
    {
        id: 'finish',
        get title() { return t('tutorials.matchSignals.finish.title'); },
        get text() { return t('tutorials.matchSignals.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.matchSignals.finish.next'); }, done: () => false
    }
]);

export const matchSignals = Object.freeze({
    id: 'matchSignals',
    get title() { return t('tutorials.matchSignals.title'); },
    get summary() { return t('tutorials.matchSignals.summary'); },
    minutes: 3,
    area: 'data',
    tags: ['mapping', 'match', 'signals', 'tags', 'units', 'conversion', 'live twin', 'data source', 'MQTT', 'OPC UA', 'push service', 'logger', 'plant'],
    start: { from: 'empty', fileName: 'Plant signals.kjt' },
    editions: ['desktop'],
    steps
});
