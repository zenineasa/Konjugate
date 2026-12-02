/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Keep and share your work" (docs/proposals/tutorials.md), starting from the Thermal Management example: the project's properties (whose
// work it is, under what licence), a run extended from where it ended without starting again (desktop: it needs the engine's checkpoints),
// the results exported as a CSV file, and the project saved with its results so they open with it. Saving and exporting go through the
// system's save dialog (in the web edition, a download), which only the person can answer: their skips open it and wait.

import { t } from '../i18n.mjs';

export const keepAndShareValues = Object.freeze({
    battery: 'Battery module',
    runSeconds: 10,
    extendTo: 20
});
const values = keepAndShareValues;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.keepAndShare.welcome.title'); },
        get text() { return t('tutorials.keepAndShare.welcome.text'); },
        get desktopText() { return t('tutorials.keepAndShare.welcome.desktop'); },
        get webText() { return t('tutorials.keepAndShare.welcome.web'); },
        advance: 'next', get nextLabel() { return t('tutorials.keepAndShare.welcome.next'); }, done: () => true
    },
    {
        id: 'properties',
        get title() { return t('tutorials.keepAndShare.properties.title'); },
        get text() { return t('tutorials.keepAndShare.properties.text'); },
        target: '#ownershipButton', skip: 'openProjectProperties',
        // Done once it has been read and closed again: the next card's Run is behind it while it is open.
        done: ({ ui }) => ui.propertiesSeen && !ui.ownershipDialogOpen
    },
    {
        id: 'run',
        get title() { return t('tutorials.keepAndShare.run.title'); },
        get text() { return t('tutorials.keepAndShare.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => ui.hasResult || ui.runModel !== null
    },
    {
        id: 'extend',
        get title() { return t('tutorials.keepAndShare.extend.title'); },
        get text() { return t('tutorials.keepAndShare.extend.text', { extendTo: values.extendTo }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#continueRun'), skip: 'extendRun', seconds: values.extendTo,
        editions: ['desktop'],
        done: ({ ui }) => ui.resultEnd >= values.extendTo - 1e-6
    },
    {
        id: 'export',
        get title() { return t('tutorials.keepAndShare.export.title'); },
        get text() { return t('tutorials.keepAndShare.export.text'); },
        get desktopText() { return t('tutorials.keepAndShare.export.desktop'); },
        get webText() { return t('tutorials.keepAndShare.export.web'); },
        target: '#exportCsvButton', skip: 'exportResults',
        done: ({ ui }) => ui.exported
    },
    {
        id: 'save',
        get title() { return t('tutorials.keepAndShare.save.title'); },
        get text() { return t('tutorials.keepAndShare.save.text'); },
        target: (ui) => (ui.saveOwnershipDialogOpen ? '#saveOwnershipContinue' : ui.saveContentDialogOpen ? '#saveContentDialog' : '#saveButton'), skip: 'saveWithResults',
        editions: ['desktop'],
        done: ({ ui }) => ui.savedWithResults
    },
    {
        // The web edition keeps a project's results in the CSV exported before, not in the project file.
        id: 'saveModel',
        get title() { return t('tutorials.keepAndShare.saveModel.title'); },
        get text() { return t('tutorials.keepAndShare.saveModel.text'); },
        editions: ['web'],
        advance: 'next', done: () => true
    },
    {
        id: 'finish',
        get title() { return t('tutorials.keepAndShare.finish.title'); },
        get text() { return t('tutorials.keepAndShare.finish.text'); },
        get desktopText() { return t('tutorials.keepAndShare.finish.desktop'); },
        get webText() { return t('tutorials.keepAndShare.finish.web'); },
        advance: 'next', get nextLabel() { return t('tutorials.keepAndShare.finish.next'); }, done: () => false
    }
]);

export const keepAndShare = Object.freeze({
    id: 'keepAndShare',
    get title() { return t('tutorials.keepAndShare.title'); },
    get summary() { return t('tutorials.keepAndShare.summary'); },
    minutes: 3,
    area: 'results',
    tags: ['save', 'save with results', 'export', 'CSV', 'spreadsheet', 'project properties', 'owner', 'license', 'licence', 'copyright', 'extend', 'continue', 'encrypted', 'share'],
    start: { from: 'example', example: 'thermalManagement.kjt' },
    editions: ['desktop', 'web'],
    steps
});
