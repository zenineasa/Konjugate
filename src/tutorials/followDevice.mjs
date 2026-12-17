/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Follow a building's controller" (docs/proposals/bacnetAndModbus.md, "What it would show"), from an empty canvas: the live twin's
// demonstration "A house, on BACnet", a simulated controller the app starts on this computer, which the twin's BACnet card reaches by its
// address, browses for its objects (named and with units, as a building's network gives them), matches to the house's model and follows
// into the control room. The closing card says how a real device is found, and where the Modbus drive's demonstration is. Desktop only,
// as the live twin is.

import { t } from '../i18n.mjs';

export const followDeviceValues = Object.freeze({ demonstration: 'houseBacnet', room: 'Living room', moves: 3 });
const values = followDeviceValues;

const demonstrationOpen = (document, ui) => ui.demonstration && (document?.nodes ?? []).some((node) => node.name === values.room);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.followDevice.welcome.title'); },
        get text() { return t('tutorials.followDevice.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.followDevice.welcome.next'); }, done: () => true
    },
    {
        id: 'openTwin',
        get title() { return t('tutorials.followDevice.openTwin.title'); },
        get text() { return t('tutorials.followDevice.openTwin.text'); },
        target: '#liveTwinButton', skip: 'openTwin',
        done: ({ document, ui }) => ui.twinWindowShown || demonstrationOpen(document, ui)
    },
    {
        id: 'chooseDemo',
        get title() { return t('tutorials.followDevice.chooseDemo.title'); },
        get text() { return t('tutorials.followDevice.chooseDemo.text'); },
        elsewhere: 'twin', skip: 'startTwinDemo', variant: values.demonstration,
        twinTarget: { name: 'chooseDemo', variant: values.demonstration },
        done: ({ document, ui }) => ui.twinSawRunning || demonstrationOpen(document, ui)
    },
    {
        id: 'watch',
        get title() { return t('tutorials.followDevice.watch.title'); },
        get text() { return t('tutorials.followDevice.watch.text'); },
        elsewhere: 'twin', skip: 'waitForTwinMoves', moves: values.moves,
        twinTarget: { name: 'room' },
        done: ({ ui }) => ui.twinMovesSeen >= values.moves || ui.twinSawAlarm
    },
    {
        id: 'finish',
        get title() { return t('tutorials.followDevice.finish.title'); },
        get text() { return t('tutorials.followDevice.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.followDevice.finish.next'); }, done: () => false
    }
]);

export const followDevice = Object.freeze({
    id: 'followDevice',
    get title() { return t('tutorials.followDevice.title'); },
    get summary() { return t('tutorials.followDevice.summary'); },
    minutes: 3,
    area: 'data',
    tags: ['BACnet', 'Modbus', 'building', 'controller', 'device', 'drive', 'PLC', 'register map', 'live twin', 'data source', 'house', 'heating'],
    start: { from: 'empty', fileName: 'Building controller.kjt' },
    editions: ['desktop'],
    steps
});
