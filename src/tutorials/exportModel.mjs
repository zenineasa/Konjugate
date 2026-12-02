/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Take a model elsewhere" (docs/proposals/tutorials.md), starting from the Spring Mass Damper example: the model exported as a standalone
// Python program (or C++, serial or parallel), which runs without Konjugate and prints the same results, and as an FMU, the standard
// package other simulation tools load as a component (desktop: it is compiled by the engine). Both go through the system's save dialog, or a
// download in the web edition, which the person answers: their skips open it and wait.

import { t } from '../i18n.mjs';

export const exportModelValues = Object.freeze({
    language: 'python',
    parallelism: 'serial'
});
const values = exportModelValues;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.exportModel.welcome.title'); },
        get text() { return t('tutorials.exportModel.welcome.text'); },
        get desktopText() { return t('tutorials.exportModel.welcome.desktop'); },
        get webText() { return t('tutorials.exportModel.welcome.web'); },
        advance: 'next', get nextLabel() { return t('tutorials.exportModel.welcome.next'); }, done: () => true
    },
    {
        id: 'openExport',
        get title() { return t('tutorials.exportModel.openExport.title'); },
        get text() { return t('tutorials.exportModel.openExport.text'); },
        target: '#exportCodeButton', skip: 'openExportCode',
        done: ({ ui }) => ui.exportDialogOpen || ui.exportedKinds.length > 0
    },
    {
        id: 'program',
        get title() { return t('tutorials.exportModel.program.title'); },
        get text() { return t('tutorials.exportModel.program.text'); },
        get desktopText() { return t('tutorials.exportModel.program.desktop'); },
        get webText() { return t('tutorials.exportModel.program.web'); },
        target: (ui) => (ui.exportDialogOpen ? '#exportCodeLanguage' : '#exportCodeButton'), skip: 'exportProgram', language: values.language, parallelism: values.parallelism,
        done: ({ ui }) => ui.exportedKinds.includes(values.language)
    },
    {
        id: 'fmu',
        get title() { return t('tutorials.exportModel.fmu.title'); },
        get text() { return t('tutorials.exportModel.fmu.text'); },
        target: (ui) => (ui.exportDialogOpen ? '#exportCodeFormat' : '#exportCodeButton'), skip: 'exportFmu',
        editions: ['desktop'],
        done: ({ ui }) => ui.exportedKinds.includes('fmu')
    },
    {
        id: 'finish',
        get title() { return t('tutorials.exportModel.finish.title'); },
        get text() { return t('tutorials.exportModel.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.exportModel.finish.next'); }, done: () => false
    }
]);

export const exportModel = Object.freeze({
    id: 'exportModel',
    get title() { return t('tutorials.exportModel.title'); },
    get summary() { return t('tutorials.exportModel.summary'); },
    minutes: 3,
    area: 'results',
    tags: ['export', 'code', 'Python', 'C++', 'program', 'standalone', 'FMU', 'FMI', 'co-simulation', 'OpenMP', 'MPI', 'parallel', 'share'],
    start: { from: 'example', example: 'springMassDamper.kjt' },
    editions: ['desktop', 'web'],
    steps
});
