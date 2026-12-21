/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Bring a system of FMUs from another tool, and send yours back" (docs/proposals/ssp.md, stage 6): a system OMSimulator wrote
// (examples/ssp/TwoFmus.ssp: Dahlquist feeding Feedthrough, with a parameter set) downloaded and opened with File › Open, its import
// report (shown as it opens) read and closed, run; a value from its parameter set changed on its node's card; the project exported as SSP and opened again with Open
// it and compare, which says the two runs are identical; and the file is ready for the tool it came from. Desktop only: the web edition
// runs no FMU and opens no SSP.

import { t } from '../i18n.mjs';

export const systemFromAnotherToolValues = Object.freeze({
    runSeconds: 3,
    ssp: 'ssp/TwoFmus.ssp',
    fileName: 'TwoFmus.ssp',
    tool: 'OMSimulator',
    source: 'Source',
    reader: 'Pass',
    // Source's decay rate, from the system's parameter set.
    value: { key: 'k', from: 0.5, to: 1 }
});
const values = systemFromAnotherToolValues;

const fmuNode = (document, name) => (document?.nodes ?? []).find((node) => node.name === name && node.implementation?.kind === 'fmi') ?? null;

// The system's FMUs are in the model (the run step checks the model it ran).
export const systemOpened = (document) => Boolean(fmuNode(document, values.source) && fmuNode(document, values.reader));
// The project came from TwoFmus.ssp (`sspFile`, the open project's import record's file: the record is kept beside the model, not in
// it), with both its FMUs.
export const openedFromSsp = ({ document, ui }) => ui?.sspFile === values.fileName && systemOpened(document);

// Source's decay rate has the new value.
export function valueChanged(document) {
    const binding = fmuNode(document, values.source)?.implementation?.bindings?.find((item) => item.key === values.value.key);
    return binding?.kind === 'value' && Number(binding.value) === values.value.to;
}

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.systemFromAnotherTool.welcome.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.welcome.text', { tool: values.tool }); },
        advance: 'next', get nextLabel() { return t('tutorials.systemFromAnotherTool.welcome.next'); }, done: () => true
    },
    {
        id: 'open',
        get title() { return t('tutorials.systemFromAnotherTool.open.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.open.text', { file: values.fileName, tool: values.tool }); },
        link: { get label() { return t('tutorials.systemFromAnotherTool.open.link', { file: values.fileName }); }, action: 'downloadTutorialData' },
        target: '#loadButton', skip: 'openTutorialSsp',
        done: openedFromSsp
    },
    {
        id: 'report',
        get title() { return t('tutorials.systemFromAnotherTool.report.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.report.text', { reader: values.reader }); },
        target: (ui) => (ui.sspReportOpen ? '#sspReportClose' : '#loadButton'), skip: 'readSspReport',
        done: ({ ui }) => ui.sspReportSeen && !ui.sspReportOpen
    },
    {
        id: 'run',
        get title() { return t('tutorials.systemFromAnotherTool.run.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.run.text', { runSeconds: values.runSeconds, source: values.source, reader: values.reader }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => systemOpened(ui.runModel) && ui.resultEnd >= values.runSeconds - 1e-9
    },
    {
        id: 'value',
        get title() { return t('tutorials.systemFromAnotherTool.value.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.value.text', { source: values.source, key: values.value.key, from: values.value.from, to: values.value.to }); },
        target: (ui) => (ui.resultsOpen ? '#closeResults' : ui.labelOf(values.source) ?? '#loadButton'), skip: 'setSspValue', value: values.value,
        done: ({ document }) => valueChanged(document)
    },
    {
        id: 'export',
        get title() { return t('tutorials.systemFromAnotherTool.export.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.export.text'); },
        target: (ui) => (ui.exportDialogOpen ? '#exportCodeFormat' : '#exportCodeButton'), skip: 'exportSspForTutorial',
        done: ({ ui }) => ui.exportedKinds.includes('ssp')
    },
    {
        id: 'compare',
        get title() { return t('tutorials.systemFromAnotherTool.compare.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.compare.text'); },
        target: (ui) => (ui.exportSspNoticeOpen ? '#exportSspCompare' : '#exportCodeButton'), skip: 'compareExportedSsp',
        done: ({ ui }) => ui.sspCompared
    },
    {
        id: 'finish',
        get title() { return t('tutorials.systemFromAnotherTool.finish.title'); },
        get text() { return t('tutorials.systemFromAnotherTool.finish.text', { tool: values.tool }); },
        advance: 'next', get nextLabel() { return t('tutorials.systemFromAnotherTool.finish.next'); }, done: () => false
    }
]);

export const systemFromAnotherTool = Object.freeze({
    id: 'systemFromAnotherTool',
    get title() { return t('tutorials.systemFromAnotherTool.title'); },
    get summary() { return t('tutorials.systemFromAnotherTool.summary'); },
    minutes: 5,
    area: 'results',
    tags: ['SSP', 'System Structure and Parameterization', 'FMU', 'FMI', 'OMSimulator', 'OpenModelica', 'easySSP', 'co-simulation', 'import', 'export', 'round trip', 'compare', 'parameter set'],
    start: { from: 'empty', fileName: 'System from another tool.kjt' },
    editions: ['desktop'],
    data: [values.ssp],
    steps
});
