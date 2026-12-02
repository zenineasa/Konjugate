/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Build from components" (docs/proposals/tutorials.md), from an empty canvas: the Single Joint Actuator example built again from the
// component library, three part templates (a voltage source, a motor, a load) joined by two relationship templates whose equations bind
// themselves to the parts' states by name. The run's numbers are the example's: the motor's current jumps to about 10 A, and its speed
// climbs to 44 rad/s in about two seconds, where the motor's torque balances friction and the load.

import { t } from '../i18n.mjs';

export const buildFromComponentsValues = Object.freeze({
    parts: [
        { template: 'voltageSource', name: 'Voltage source' },
        { template: 'motor', name: 'Motor' },
        { template: 'torqueLoad', name: 'Torque load' }
    ],
    armature: { template: 'armatureDynamics', name: 'Armature dynamics', from: 'Voltage source', to: 'Motor' },
    shaft: { template: 'shaftDynamics', name: 'Shaft dynamics', from: 'Torque load', to: 'Motor' },
    runSeconds: 5
});
const values = buildFromComponentsValues;

const nodeId = (document, name) => (document?.nodes ?? []).find((node) => node.name === name)?.id;
const partsPlaced = (document) => values.parts.every((part) => nodeId(document, part.name) !== undefined);
const connected = (document, { name, from, to }) => (document?.edges ?? []).some((edge) => edge.name === name
    && edge.source?.nodeId === nodeId(document, from) && edge.target?.nodeId === nodeId(document, to));

// Where a step that applies a relationship template points: the template, then each end in turn, the second of which makes it.
const connectTarget = (connection) => (ui) => {
    if (ui.endpointPick === 'source') return ui.labelOf(connection.from);
    if (ui.endpointPick === 'target') return ui.labelOf(connection.to);
    return ui.libraryOpen ? `[data-template-id="${connection.template}"]` : '#componentLibraryButton';
};

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.buildFromComponents.welcome.title'); },
        get text() { return t('tutorials.buildFromComponents.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.buildFromComponents.welcome.next'); }, done: () => true
    },
    {
        id: 'openLibrary',
        get title() { return t('tutorials.buildFromComponents.openLibrary.title'); },
        get text() { return t('tutorials.buildFromComponents.openLibrary.text'); },
        target: '#componentLibraryButton', skip: 'openLibrary',
        done: ({ document, ui }) => ui.libraryOpen || partsPlaced(document)
    },
    {
        id: 'placeParts',
        get title() { return t('tutorials.buildFromComponents.placeParts.title'); },
        get text() { return t('tutorials.buildFromComponents.placeParts.text'); },
        target: (ui) => (ui.libraryOpen ? '#componentLibraryPanel' : '#componentLibraryButton'), skip: 'placeTemplates', templates: values.parts,
        done: ({ document }) => partsPlaced(document)
    },
    {
        id: 'armature',
        get title() { return t('tutorials.buildFromComponents.armature.title'); },
        get text() { return t('tutorials.buildFromComponents.armature.text', { armatureName: values.armature.name, armatureFrom: values.armature.from, armatureTo: values.armature.to }); },
        target: connectTarget(values.armature), skip: 'connectTemplate', connection: values.armature,
        done: ({ document }) => connected(document, values.armature)
    },
    {
        id: 'shaft',
        get title() { return t('tutorials.buildFromComponents.shaft.title'); },
        get text() { return t('tutorials.buildFromComponents.shaft.text', { shaftName: values.shaft.name, shaftFrom: values.shaft.from, shaftTo: values.shaft.to }); },
        target: connectTarget(values.shaft), skip: 'connectTemplate', connection: values.shaft,
        done: ({ document }) => connected(document, values.shaft)
    },
    {
        id: 'run',
        get title() { return t('tutorials.buildFromComponents.run.title'); },
        get text() { return t('tutorials.buildFromComponents.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => connected(ui.runModel, values.armature) && connected(ui.runModel, values.shaft)
    },
    {
        id: 'plot',
        // Its text says what the plot shows: it waits for Next once the plot is on screen.
        waitForNext: true,
        get title() { return t('tutorials.buildFromComponents.plot.title'); },
        get text() { return t('tutorials.buildFromComponents.plot.text'); },
        target: (ui) => (ui.nodePlotVisible ? '#nodeResultPlot' : ui.labelOf('Motor')), skip: 'plotNode', node: 'Motor',
        done: ({ ui }) => ui.plotsSeenSinceRun.includes('Motor')
    },
    {
        id: 'finish',
        get title() { return t('tutorials.buildFromComponents.finish.title'); },
        get text() { return t('tutorials.buildFromComponents.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.buildFromComponents.finish.next'); }, done: () => false
    }
]);

export const buildFromComponents = Object.freeze({
    id: 'buildFromComponents',
    get title() { return t('tutorials.buildFromComponents.title'); },
    get summary() { return t('tutorials.buildFromComponents.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['component library', 'components', 'templates', 'parts', 'library', 'motor', 'electrical', 'mechanical', 'ports', 'assemble', 'build'],
    start: { from: 'empty', fileName: 'Motor and load.kjt' },
    editions: ['desktop', 'web'],
    steps
});
