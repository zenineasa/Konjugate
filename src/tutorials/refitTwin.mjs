/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Refit a drifting twin" (docs/proposals/tutorials.md), from an empty canvas: the live twin's demonstration "A rig that drifts", played at
// 60× so there is time to work, the control room's Engineer view refitting the tank's heat loss on the latest readings and keeping the
// result in the model, the sandbox trying something ahead of the readings (the heater off) and keeping it as a draft scenario, and the
// forecast told the operator's plan for the heater (docs/proposals/predictionActualWindow.md, "The inputs in the forecast"), so it sees
// the heater go off before it does. The tank's model starts with a heat loss of 20 W/K; the drifting tank loses heat 10 % faster every
// hour; its operator switches the heater on at 09:00 UTC, off at 11:00, on at 12:00 and off at 14:00 (examples/dataSources/
// simulatedTankRig.py, the recording's clock starting at 09:00 UTC). Desktop only, as the live twin is.

import { t } from '../i18n.mjs';

export const refitTwinValues = Object.freeze({
    demonstration: 'drifting',
    pace: '60',
    heatLoss: { parameterId: 10, from: 20 },
    tank: 'Water tank',
    // The operator's plan for the heater, by the rig's clock, as the person types it.
    heater: { input: 'heaterPower', name: 'Heater power', plan: '09:00 1000\n11:00 0\n12:00 1000\n14:00 0', timeZone: 'UTC' }
});
const values = refitTwinValues;

const heatLoss = (document) => (document?.edges ?? []).flatMap((edge) => edge.parameters ?? []).find((parameter) => parameter.id === values.heatLoss.parameterId)?.value;
const refitKept = (document) => heatLoss(document) !== undefined && heatLoss(document) !== values.heatLoss.from;
const demonstrationOpen = (document, ui) => ui.demonstration && (document?.nodes ?? []).some((node) => node.name === values.tank);
// The heater's plan as the twin keeps it, and whether it is by the rig's clock (UTC, by any of its names).
const heaterPlan = (ui) => ui.twinInputs?.[values.heater.input];
const utc = (zone) => ['UTC', 'Etc/UTC', 'Etc/Universal', 'Universal', 'Etc/Zulu', 'Zulu', 'GMT', 'Etc/GMT', 'Etc/GMT0', 'Etc/GMT+0', 'Etc/GMT-0', 'GMT0', 'Etc/Greenwich', 'Greenwich'].includes(zone);
const planByRigClock = (ui) => heaterPlan(ui)?.forecast === 'plan' && utc(heaterPlan(ui).plan?.timeZone);

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.refitTwin.welcome.title'); },
        get text() { return t('tutorials.refitTwin.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.refitTwin.welcome.next'); }, done: () => true
    },
    {
        id: 'openTwin',
        get title() { return t('tutorials.refitTwin.openTwin.title'); },
        get text() { return t('tutorials.refitTwin.openTwin.text'); },
        target: '#liveTwinButton', skip: 'openTwin',
        done: ({ document, ui }) => ui.twinWindowShown || demonstrationOpen(document, ui)
    },
    {
        id: 'chooseDemo',
        get title() { return t('tutorials.refitTwin.chooseDemo.title'); },
        get text() { return t('tutorials.refitTwin.chooseDemo.text'); },
        elsewhere: 'twin', skip: 'startTwinDemo', variant: values.demonstration, pace: values.pace,
        twinTarget: { name: 'chooseDemo', variant: values.demonstration, pace: values.pace },
        done: ({ ui }) => ui.twinSawRunning
    },
    {
        id: 'refit',
        get title() { return t('tutorials.refitTwin.refit.title'); },
        get text() { return t('tutorials.refitTwin.refit.text'); },
        elsewhere: 'twin', skip: 'refitTwinAndKeep',
        twinTarget: { name: 'refit' },
        done: ({ document }) => refitKept(document)
    },
    {
        id: 'try',
        get title() { return t('tutorials.refitTwin.try.title'); },
        get text() { return t('tutorials.refitTwin.try.text'); },
        elsewhere: 'twin', skip: 'tryInTwinSandbox',
        twinTarget: { name: 'try' },
        done: ({ ui }) => ui.scenarios > 0
    },
    {
        id: 'plan',
        get title() { return t('tutorials.refitTwin.plan.title'); },
        get text() { return t('tutorials.refitTwin.plan.text'); },
        elsewhere: 'twin', skip: 'planTwinInput', input: values.heater.input, plan: values.heater.plan, timeZone: values.heater.timeZone,
        twinTarget: { name: 'plan', input: values.heater.input, timeZone: values.heater.timeZone },
        // Done once the twin has forecast with the plan by the rig's clock and a switch was ahead in it: the turn the text promises, seen.
        status: (ui) => {
            const kept = heaterPlan(ui);
            if (kept?.forecast !== 'plan') return '';
            if (!planByRigClock(ui)) return kept.plan?.timeZone ? t('tutorials.refitTwin.plan.status.otherZone', { zone: kept.plan.timeZone }) : t('tutorials.refitTwin.plan.status.unknownZone');
            return t('tutorials.refitTwin.plan.status.kept');
        },
        done: ({ ui }) => planByRigClock(ui) && ui.twinSawPlanTurn
    },
    {
        id: 'finish',
        get title() { return t('tutorials.refitTwin.finish.title'); },
        get text() { return t('tutorials.refitTwin.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.refitTwin.finish.next'); }, done: () => false
    }
]);

export const refitTwin = Object.freeze({
    id: 'refitTwin',
    get title() { return t('tutorials.refitTwin.title'); },
    get summary() { return t('tutorials.refitTwin.summary'); },
    minutes: 7,
    area: 'data',
    tags: ['live twin', 'refit', 'engineer', 'drift', 'calibrate', 'sandbox', 'scenario', 'try something', 'estimator', 'forecast', 'warning', 'tank', 'plan', 'schedule', 'inputs', 'from the model'],
    start: { from: 'empty', fileName: 'Drifting rig.kjt' },
    editions: ['desktop'],
    steps
});
