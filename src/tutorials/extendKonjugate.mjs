/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Extend Konjugate" (docs/proposals/tutorials.md), starting from the Thermal Management example: the Extensions dialog's Discover list,
// an entry read, the Results Analysis add-on installed from it (from its publisher's release, so it needs the internet), Konjugate
// restarted to activate it (the tutorial carries on after the restart, at the step it was on), a run, and the add-on opened on the run's
// results from its button on the left rail. Add-ons open windows of their own beside the project window, so this is for the desktop app.

import { t } from '../i18n.mjs';

export const extendKonjugateValues = Object.freeze({
    prefix: 'konjugate.resultPlotViewer',
    title: 'Results Analysis', // i18n-ignore: an add-on's name
    runSeconds: 10
});
const values = extendKonjugateValues;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.extendKonjugate.welcome.title'); },
        get text() { return t('tutorials.extendKonjugate.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.extendKonjugate.welcome.next'); }, done: () => true
    },
    {
        id: 'discover',
        get title() { return t('tutorials.extendKonjugate.discover.title'); },
        get text() { return t('tutorials.extendKonjugate.discover.text'); },
        target: (ui) => (ui.extensionsOpen ? '.extensionsTab[data-extensions-mode="discover"]' : '#extensionsButton'), skip: 'openDiscover',
        done: ({ ui }) => ui.discoverSeen || ui.installed.includes(values.prefix)
    },
    {
        id: 'read',
        get title() { return t('tutorials.extendKonjugate.read.title', { title: values.title }); },
        get text() { return t('tutorials.extendKonjugate.read.text', { title: values.title }); },
        target: '#extensionsResults', skip: 'selectExtension', prefix: values.prefix,
        done: ({ ui }) => ui.discoverEntry === values.title || ui.installed.includes(values.prefix)
    },
    {
        id: 'install',
        get title() { return t('tutorials.extendKonjugate.install.title'); },
        get text() { return t('tutorials.extendKonjugate.install.text'); },
        target: '#extensionsDiscoverInstall', skip: 'installExtension', prefix: values.prefix,
        done: ({ ui }) => ui.installed.includes(values.prefix)
    },
    {
        id: 'restart',
        get title() { return t('tutorials.extendKonjugate.restart.title'); },
        get text() { return t('tutorials.extendKonjugate.restart.text'); },
        target: '#extensionsRestartNow', skip: 'restartForExtension',
        done: ({ ui }) => ui.addonActive(values.prefix)
    },
    {
        id: 'run',
        get title() { return t('tutorials.extendKonjugate.run.title'); },
        get text() { return t('tutorials.extendKonjugate.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'open',
        get title() { return t('tutorials.extendKonjugate.open.title'); },
        get text() { return t('tutorials.extendKonjugate.open.text', { title: values.title }); },
        target: (ui) => ui.addonButtonOf(values.prefix), skip: 'openAddon', prefix: values.prefix,
        done: ({ ui }) => ui.addonsOpened.includes(values.prefix)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.extendKonjugate.finish.title'); },
        get text() { return t('tutorials.extendKonjugate.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.extendKonjugate.finish.next'); }, done: () => false
    }
]);

export const extendKonjugate = Object.freeze({
    id: 'extendKonjugate',
    get title() { return t('tutorials.extendKonjugate.title'); },
    get summary() { return t('tutorials.extendKonjugate.summary'); },
    minutes: 4,
    area: 'results',
    tags: ['extensions', 'add-on', 'addon', 'plugin', 'install', 'discover', 'registry', 'results analysis', 'package', 'update'],
    start: { from: 'example', example: 'thermalManagement.kjt' },
    editions: ['desktop'],
    steps
});
