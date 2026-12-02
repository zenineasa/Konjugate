/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Reuse a part of a model" (docs/proposals/subsystemComponents.md#tutorials): the Thermal Equilibrium example's two bodies folded into a
// subsystem, which is a component; a state of it made a port and its conductance exposed; a second instance placed beside it, with a
// conductance of its own; the two connected; run; and the component saved to My library, which works in both editions and needs no file
// picker.

import { t } from '../i18n.mjs';
import { acceptedNames, isAcceptedName } from './steps.mjs';

// The names the person types (the subsystem's, the port's) are asked in their language, and the checks take that or the English;
// the relationship the connecting skip makes is named in it too. The example's own names (its bodies, its conductance) stay as it has them.
export const reuseComponentValues = Object.freeze({
    get subsystem() { return t('tutorials.reuseComponent.value.subsystem'); },
    englishSubsystem: 'Pair',
    port: Object.freeze({ node: 'Cold body', symbol: 'temperature', get name() { return t('tutorials.reuseComponent.value.port'); }, englishName: 'Outlet' }),
    parameter: { symbol: 'conductance', name: 'Conductance', secondValue: 10 },
    link: Object.freeze({ from: 'Cold body', to: 'Hot body', get name() { return t('tutorials.reuseComponent.value.link'); } }),
    runSeconds: 60
});
const values = reuseComponentValues;
// The names the subsystem may have, which the renderer's skips find it by too (`subsystemNames`, src/renderer/renderer.mjs's stepNamed).
const subsystemNames = () => acceptedNames(values.subsystem, values.englishSubsystem);
// The subsystem's label on the canvas, under whichever of its names it has.
const subsystemLabel = (ui) => subsystemNames().map((name) => ui.subsystemLabelOf(name)).find(Boolean) ?? null;

const instances = (document) => (document?.subsystems ?? []).filter((subsystem) => subsystem.definitionId != null && subsystem.parentSubsystemId == null);
const definitionOf = (document, subsystem) => (document?.subsystemDefinitions ?? []).find((definition) => definition.id === subsystem?.definitionId) ?? null;
const pair = (document) => instances(document).find((subsystem) => isAcceptedName(subsystem.name, subsystemNames())) ?? instances(document)[0] ?? null;
const pairDefinition = (document) => definitionOf(document, pair(document))?.document ?? null;
const folded = (document) => instances(document).some((subsystem) => (document.nodes ?? []).filter((node) => node.subsystemId === subsystem.id).length >= 2);
const portNamed = (document) => (pairDefinition(document)?.component?.ports ?? []).some((port) => isAcceptedName(port.name, acceptedNames(values.port.name, values.port.englishName)));
const exposed = (document) => (pairDefinition(document)?.sharedParameters ?? []).some((shared) => shared.exposed && shared.symbol === values.parameter.symbol);
const twoInstances = (document) => {
    const first = pair(document);
    return Boolean(first) && instances(document).filter((subsystem) => subsystem.definitionId === first.definitionId).length >= 2;
};
// Each instance's copy has a symbol of its own in the project ("conductance", "conductance2"), so it is found by its start.
const ownValue = (document) => (document?.sharedParameters ?? []).some((shared) => String(shared.symbol).startsWith(values.parameter.symbol) && shared.subsystemId != null && Number(shared.value) === values.parameter.secondValue);
// A relationship from a node of one instance to a node of the other.
const connected = (document) => {
    const owner = new Map((document?.nodes ?? []).map((node) => [node.id, node.subsystemId ?? null]));
    const ids = new Set(instances(document).map((subsystem) => subsystem.id));
    return (document?.edges ?? []).some((edge) => {
        const from = owner.get(edge.source?.nodeId);
        const to = owner.get(edge.target?.nodeId);
        return ids.has(from) && ids.has(to) && from !== to;
    });
};

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.reuseComponent.welcome.title'); },
        get text() { return t('tutorials.reuseComponent.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.reuseComponent.welcome.next'); }, done: () => true
    },
    {
        id: 'fold',
        get title() { return t('tutorials.reuseComponent.fold.title'); },
        get text() { return t('tutorials.reuseComponent.fold.text', { subsystem: values.subsystem }); },
        // Create subsystem is off until the bodies are selected: until then the ring is on Add, whose menu has Select all.
        target: (ui) => (ui.subsystemDialogOpen ? '#subsystemName' : ui.selectedCount >= 2 ? '#createSubsystem' : '#addButton'), skip: 'createSubsystem', get name() { return values.subsystem; },
        done: ({ document }) => folded(document)
    },
    {
        id: 'openCard',
        get title() { return t('tutorials.reuseComponent.openCard.title'); },
        get text() { return t('tutorials.reuseComponent.openCard.text', { subsystem: values.subsystem }); },
        target: (ui) => subsystemLabel(ui), skip: 'openSubsystemCard', get name() { return values.subsystem; }, get names() { return subsystemNames(); },
        done: ({ document, ui }) => isAcceptedName(ui.subsystemCardFor, subsystemNames()) || twoInstances(document)
    },
    {
        id: 'port',
        get title() { return t('tutorials.reuseComponent.port.title'); },
        get text() { return t('tutorials.reuseComponent.port.text', { portNode: values.port.node, portSymbol: values.port.symbol, portName: values.port.name }); },
        target: (ui) => (ui.subsystemCardFor ? '#subsystemAddPort' : subsystemLabel(ui)), skip: 'declarePort', get subsystem() { return values.subsystem; }, get subsystemNames() { return subsystemNames(); }, node: values.port.node, symbol: values.port.symbol, get name() { return values.port.name; },
        done: ({ document }) => portNamed(document)
    },
    {
        id: 'expose',
        get title() { return t('tutorials.reuseComponent.expose.title'); },
        get text() { return t('tutorials.reuseComponent.expose.text', { parameterName: values.parameter.name, parameterSymbol: values.parameter.symbol }); },
        target: (ui) => (ui.subsystemCardFor ? '#subsystemExposeParameter' : subsystemLabel(ui)), skip: 'exposeParameter', get subsystem() { return values.subsystem; }, get subsystemNames() { return subsystemNames(); }, symbol: values.parameter.symbol,
        done: ({ document }) => exposed(document)
    },
    {
        id: 'another',
        get title() { return t('tutorials.reuseComponent.another.title'); },
        get text() { return t('tutorials.reuseComponent.another.text', { subsystem: values.subsystem }); },
        target: (ui) => (ui.subsystemCardFor ? '#subsystemPlaceAnother' : subsystemLabel(ui)), skip: 'placeAnotherInstance', get subsystem() { return values.subsystem; }, get subsystemNames() { return subsystemNames(); },
        done: ({ document }) => twoInstances(document)
    },
    {
        id: 'ownValue',
        get title() { return t('tutorials.reuseComponent.ownValue.title'); },
        get text() { return t('tutorials.reuseComponent.ownValue.text', { subsystem: values.subsystem, parameterName: values.parameter.name, parameterSecondValue: values.parameter.secondValue }); },
        target: (ui) => (ui.subsystemCardFor ? '#subsystemEditorParameterList [data-parameter-value]' : '#canvas'), skip: 'setInstanceParameter', symbol: values.parameter.symbol, value: values.parameter.secondValue,
        done: ({ document }) => ownValue(document)
    },
    {
        id: 'connect',
        get title() { return t('tutorials.reuseComponent.connect.title'); },
        get text() { return t('tutorials.reuseComponent.connect.text', { subsystem: values.subsystem, linkFrom: values.link.from, linkTo: values.link.to }); },
        target: (ui) => (ui.endpointPick ? '#endpointPickList' : '#addButton'), skip: 'connectInstances', from: values.link.from, to: values.link.to, get name() { return values.link.name; },
        done: ({ document }) => connected(document)
    },
    {
        id: 'run',
        get title() { return t('tutorials.reuseComponent.run.title'); },
        get text() { return t('tutorials.reuseComponent.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds,
        done: ({ ui }) => connected(ui.runModel)
    },
    {
        id: 'library',
        get title() { return t('tutorials.reuseComponent.library.title'); },
        get text() { return t('tutorials.reuseComponent.library.text', { subsystem: values.subsystem }); },
        // What can be done next: the results closed, a box selected, then Save to my library (off until both are done).
        target: (ui) => (ui.templateDialogOpen ? '#templateSubmit' : ui.hasResult ? (ui.closeResultsDialogOpen ? '#confirmCloseResults' : '#closeResults')
            : ui.saveToLibraryReady ? '#saveTemplateButton' : subsystemLabel(ui)),
        skip: 'saveSubsystemToLibrary', get subsystem() { return values.subsystem; }, get subsystemNames() { return subsystemNames(); },
        done: ({ ui }) => ui.libraryComponents.some((name) => isAcceptedName(name, subsystemNames()))
    },
    {
        id: 'fromLibrary',
        get title() { return t('tutorials.reuseComponent.fromLibrary.title'); },
        get text() { return t('tutorials.reuseComponent.fromLibrary.text', { subsystem: values.subsystem }); },
        target: (ui) => (ui.componentPlaceOpen ? '#componentPlaceConfirm' : ui.libraryOpen ? subsystemNames().map((name) => ui.libraryTemplateOf(name)).find(Boolean) ?? '#componentLibrarySearch' : '#componentLibraryButton'), skip: 'placeFromLibrary', get subsystem() { return values.subsystem; }, get subsystemNames() { return subsystemNames(); },
        done: ({ document }) => (document?.subsystemDefinitions ?? []).some((definition) => definition.link?.kind === 'library')
    },
    {
        id: 'finish',
        get title() { return t('tutorials.reuseComponent.finish.title'); },
        get text() { return t('tutorials.reuseComponent.finish.text', { subsystem: values.subsystem }); },
        advance: 'next', get nextLabel() { return t('tutorials.reuseComponent.finish.next'); }, done: () => false
    }
]);

export const reuseComponent = Object.freeze({
    id: 'reuseComponent',
    get title() { return t('tutorials.reuseComponent.title'); },
    get summary() { return t('tutorials.reuseComponent.summary'); },
    minutes: 6,
    area: 'modelling',
    tags: ['component', 'subsystem', 'reuse', 'instance', 'port', 'expose', 'parameter', 'my library', 'link', 'place another', 'thermal'],
    start: { from: 'example', example: 'thermalEquilibrium.kjt' },
    editions: ['desktop', 'web'],
    steps
});
