/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Bring in a controller from another tool" (docs/proposals/rootPorts.md, stage 8), starting from the Heated room model beside the
// examples (examples/pidController/HeatedRoom.kjt): a PI controller drawn in OpenModelica from the Modelica Standard Library's blocks and
// exported as an FMU (examples/pidController/PidController.fmu) is put in the library, added as a box with ports, connected by dragging
// (its measurement to the room's temperature, its setpoint to the setpoint, its command to the room's heater), run; then compared with the
// same room controlled by the same PI controller written in Konjugate, switched on for it; and its gain changed on its card. Desktop
// only: the web edition runs no FMU.

import { t } from '../i18n.mjs';

export const controllerFromAnotherToolValues = Object.freeze({
    runSeconds: 14400,
    fmu: 'PidController',
    room: 'Room',
    setpoint: 'Setpoint',
    twin: 'Room with Konjugate PI',
    // The FMU's inputs and output, and the states of ours each connects to.
    measurement: { key: 'measurement', node: 'Room', symbol: 'temperature', row: 0 },
    wanted: { key: 'setpoint', node: 'Setpoint', symbol: 'setpoint', row: 0 },
    command: { key: 'command', node: 'Room', symbol: 'heater', row: 1 },
    gain: { key: 'k', from: 0.5, to: 2 },
    fmus: ['pidController/PidController.fmu']
});
const values = controllerFromAnotherToolValues;

const nodeNamed = (document, name) => (document?.nodes ?? []).find((node) => node.name === name) ?? null;
const fmuNode = (document) => (document?.nodes ?? []).find((node) => node.name === values.fmu && node.implementation?.kind === 'fmi') ?? null;
const stateOf = (document, name, symbol) => nodeNamed(document, name)?.states?.find((state) => state.symbol === symbol) ?? null;

// An input of the FMU reads the state it should.
export function controllerInputConnected(document, input) {
    const fmu = fmuNode(document);
    const state = stateOf(document, input.node, input.symbol);
    const binding = fmu?.implementation?.bindings?.find((item) => item.key === input.key);
    return Boolean(state && binding?.kind === 'state' && binding.nodeId === nodeNamed(document, input.node).id && binding.stateId === state.id);
}

// The room's heater is set from the FMU's command, by a relationship.
export function controllerCommandConnected(document) {
    const fmu = fmuNode(document);
    const command = fmu?.states?.find((state) => fmu.implementation.outputs?.some((output) => output.key === values.command.key && output.stateId === state.id));
    const heater = stateOf(document, values.command.node, values.command.symbol);
    return Boolean(command && heater && (document.edges ?? []).some((edge) => edge.enabled !== false
        && edge.source?.nodeId === fmu.id && edge.source?.stateId === command.id && edge.target?.nodeId === nodeNamed(document, values.command.node).id && edge.target?.stateId === heater.id));
}

export const controllerConnected = (document) => controllerInputConnected(document, values.measurement) && controllerInputConnected(document, values.wanted) && controllerCommandConnected(document);

// The room with Konjugate's PI is switched on, with what gives it the setpoint.
export const twinSwitchedOn = (document) => nodeNamed(document, values.twin)?.enabled !== false
    && (document?.edges ?? []).some((edge) => edge.target?.nodeId === nodeNamed(document, values.twin)?.id && edge.enabled !== false);

// The FMU's gain is given a value of its own.
export function gainChanged(document) {
    const binding = fmuNode(document)?.implementation?.bindings?.find((item) => item.key === values.gain.key);
    return binding?.kind === 'value' && Number(binding.value) === values.gain.to;
}

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.controllerFromAnotherTool.welcome.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.controllerFromAnotherTool.welcome.next'); }, done: () => true
    },
    {
        id: 'add',
        get title() { return t('tutorials.controllerFromAnotherTool.add.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.add.text', { fmu: values.fmu }); },
        target: (ui) => (ui.resultsOpen ? '#closeResults' : '#addButton'), fill: 'putExampleFmus', get fillLabel() { return t('tutorials.controllerFromAnotherTool.add.fill'); }, skip: 'addExampleFmus',
        done: ({ document }) => Boolean(fmuNode(document))
    },
    {
        id: 'measurement',
        get title() { return t('tutorials.controllerFromAnotherTool.measurement.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.measurement.text', { room: values.room }); },
        target: (ui) => ui.boxPortOf('input', values.measurement.key) ?? ui.labelOf(values.fmu) ?? '#addButton', skip: 'connectControllerInput', input: values.measurement,
        done: ({ document }) => controllerInputConnected(document, values.measurement)
    },
    {
        id: 'wanted',
        get title() { return t('tutorials.controllerFromAnotherTool.wanted.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.wanted.text', { setpoint: values.setpoint }); },
        target: (ui) => ui.boxPortOf('input', values.wanted.key) ?? ui.labelOf(values.fmu) ?? '#addButton', skip: 'connectControllerInput', input: values.wanted,
        done: ({ document }) => controllerInputConnected(document, values.wanted)
    },
    {
        id: 'command',
        get title() { return t('tutorials.controllerFromAnotherTool.command.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.command.text', { room: values.room }); },
        target: (ui) => ui.boxPortOf('output', values.command.key) ?? ui.labelOf(values.fmu) ?? '#addButton', skip: 'connectControllerOutput',
        done: ({ document }) => controllerCommandConnected(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.controllerFromAnotherTool.run.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.run.text', { runSeconds3600: values.runSeconds / 3600, room: values.room }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => controllerConnected(ui.runModel) && ui.resultEnd >= values.runSeconds - 1e-9
    },
    {
        id: 'compare',
        get title() { return t('tutorials.controllerFromAnotherTool.compare.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.compare.text', { twin: values.twin }); },
        target: (ui) => (ui.resultsOpen ? '#closeResults' : ui.runDialogOpen ? '#startRun' : '#runButton'), fill: 'switchOnTwin', get fillLabel() { return t('tutorials.controllerFromAnotherTool.compare.fill'); }, skip: 'compareWithTwin', runSeconds: values.runSeconds,
        done: ({ ui }) => twinSwitchedOn(ui.runModel) && controllerConnected(ui.runModel) && ui.resultEnd >= values.runSeconds - 1e-9
    },
    {
        id: 'gain',
        get title() { return t('tutorials.controllerFromAnotherTool.gain.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.gain.text', { fmu: values.fmu, gainFrom: values.gain.from, gainTo: values.gain.to }); },
        target: (ui) => (ui.resultsOpen ? '#closeResults' : ui.labelOf(values.fmu) ?? '#addButton'), skip: 'setControllerGain', runSeconds: values.runSeconds, gain: values.gain,
        done: ({ ui }) => gainChanged(ui.runModel) && ui.resultEnd >= values.runSeconds - 1e-9
    },
    {
        id: 'finish',
        get title() { return t('tutorials.controllerFromAnotherTool.finish.title'); },
        get text() { return t('tutorials.controllerFromAnotherTool.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.controllerFromAnotherTool.finish.next'); }, done: () => false
    }
]);

export const controllerFromAnotherTool = Object.freeze({
    id: 'controllerFromAnotherTool',
    get title() { return t('tutorials.controllerFromAnotherTool.title'); },
    get summary() { return t('tutorials.controllerFromAnotherTool.summary'); },
    minutes: 6,
    area: 'control',
    tags: ['FMU', 'FMI', 'OpenModelica', 'Modelica', 'PID', 'PI', 'controller', 'connect', 'ports', 'co-simulation', 'compare', 'tune'],
    start: { from: 'example', example: 'pidController/HeatedRoom.kjt' },
    editions: ['desktop'],
    fmus: values.fmus,
    steps
});
