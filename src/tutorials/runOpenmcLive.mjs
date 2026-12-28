/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Run OpenMC inside a model" (docs/proposals/tutorials.md), starting from the KRUSTY Free Run example, whose OpenMC node is in use as its
// fitted version: the OpenMC extension installed from Discover (from its publisher's release, so it needs the internet) and Konjugate
// restarted to start its window, the providers' Python pointed at one that has OpenMC, the example saved as the person's own project, the
// extension's krusty folder put beside it (copied by the person, from where "Show the krusty folder" shows it, or by "Skip this step"), the
// node's calculations made quick, Live chosen, a short live run, and Compare live and fitted. OpenMC and its nuclear data come from outside
// Konjugate, and the extension's windows and programs run on the desktop, so this is for the desktop app.

import { t } from '../i18n.mjs';

export const runOpenmcLiveValues = Object.freeze({
    prefix: 'konjugate.openmc',
    title: 'OpenMC', // i18n-ignore: an extension's name
    node: 'OpenMC', // i18n-ignore: the example's node, by its name in the example
    module: 'openmc',
    sample: Object.freeze({ addonId: 'konjugate.openmc', path: 'samples/krusty' }),
    folder: 'krusty',
    // A calculation of about a minute on eight threads, where the example's (300,000 particles for each of 100 active batches) takes about
    // 11: k-effective to about 100 pcm, against the 108 pcm the reactor starts above critical. The model has 20 inactive batches.
    particles: 20000,
    batches: 50,
    inactiveBatches: 20,
    // Three simulated minutes: four calculations, at 0, 60, 120 and 180 s.
    runSeconds: 180,
    // How long a live run or a comparison is waited for by "Skip this step": four calculations, each started in a process of its own.
    waitSeconds: 900
});
const values = runOpenmcLiveValues;

// The example's OpenMC node in a document, and its settings and fitted version.
const openmcNode = (document) => (document?.nodes ?? []).find((node) => node.implementation?.kind === 'plugin' && node.implementation.pluginId === values.prefix) ?? null;
// Particles and batches no more than the tutorial's (and batches more than the model's inactive ones): each calculation quick.
export const quickCalculations = (document) => {
    const settings = openmcNode(document)?.implementation.settings ?? {};
    return Number(settings.particles) > 0 && Number(settings.particles) <= values.particles
        && Number(settings.batches) > values.inactiveBatches && Number(settings.batches) <= values.batches;
};
// A control on the OpenMC node's card while it is open; the node, to open it, while it is not.
const onCard = (ui, selector) => (ui.nodeEditorFor === values.node ? selector : ui.labelOf(values.node));
const inUse = (document) => openmcNode(document)?.implementation.fitted?.use ?? null;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.runOpenmcLive.welcome.title'); },
        get text() { return t('tutorials.runOpenmcLive.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.runOpenmcLive.welcome.next'); }, done: () => true
    },
    {
        id: 'discover',
        get title() { return t('tutorials.runOpenmcLive.discover.title'); },
        get text() { return t('tutorials.runOpenmcLive.discover.text'); },
        target: (ui) => (ui.extensionsOpen ? '.extensionsTab[data-extensions-mode="discover"]' : '#extensionsButton'), skip: 'openDiscover',
        done: ({ ui }) => ui.discoverSeen || ui.installed.includes(values.prefix)
    },
    {
        id: 'read',
        get title() { return t('tutorials.runOpenmcLive.read.title', { title: values.title }); },
        get text() { return t('tutorials.runOpenmcLive.read.text', { title: values.title }); },
        target: '#extensionsResults', skip: 'selectExtension', prefix: values.prefix,
        done: ({ ui }) => ui.discoverEntry === values.title || ui.installed.includes(values.prefix)
    },
    {
        id: 'install',
        get title() { return t('tutorials.runOpenmcLive.install.title'); },
        get text() { return t('tutorials.runOpenmcLive.install.text'); },
        target: '#extensionsDiscoverInstall', skip: 'installExtension', prefix: values.prefix,
        done: ({ ui }) => ui.installed.includes(values.prefix)
    },
    {
        id: 'restart',
        get title() { return t('tutorials.runOpenmcLive.restart.title'); },
        get text() { return t('tutorials.runOpenmcLive.restart.text'); },
        target: '#extensionsRestartNow', skip: 'restartForExtension',
        done: ({ ui }) => ui.addonActive(values.prefix)
    },
    {
        id: 'python',
        get title() { return t('tutorials.runOpenmcLive.python.title'); },
        get text() { return t('tutorials.runOpenmcLive.python.text'); },
        target: (ui) => (ui.providersShown ? '#pythonChoice' : ui.settingsOpen ? '[data-settings-target="providers"]' : '#settingsButton'), skip: 'openProviders',
        module: values.module,
        done: ({ ui }) => ui.pythonHas(values.module)
    },
    {
        id: 'save',
        get title() { return t('tutorials.runOpenmcLive.save.title'); },
        get text() { return t('tutorials.runOpenmcLive.save.text'); },
        target: '#saveButton', skip: 'saveProjectAs',
        done: ({ ui }) => ui.projectSaved
    },
    {
        id: 'copy',
        get title() { return t('tutorials.runOpenmcLive.copy.title', { folder: values.folder }); },
        get text() { return t('tutorials.runOpenmcLive.copy.text', { folder: values.folder }); },
        link: { get label() { return t('tutorials.runOpenmcLive.copy.link', { folder: values.folder }); }, action: 'revealPluginSample' },
        target: (ui) => ui.labelOf(values.node), skip: 'copyPluginSample', sample: values.sample,
        done: ({ ui }) => ui.sampleBeside(values.sample)
    },
    {
        id: 'card',
        get title() { return t('tutorials.runOpenmcLive.card.title', { node: values.node }); },
        get text() { return t('tutorials.runOpenmcLive.card.text', { node: values.node }); },
        target: (ui) => ui.labelOf(values.node), skip: 'openNode', node: values.node,
        done: ({ document, ui }) => ui.nodeEditorFor === values.node || quickCalculations(document) || inUse(document) === 'live'
    },
    {
        id: 'quick',
        get title() { return t('tutorials.runOpenmcLive.quick.title'); },
        get text() { return t('tutorials.runOpenmcLive.quick.text', { particles: values.particles, batches: values.batches }); },
        target: (ui) => onCard(ui, '#nodeProgramPluginSettings .pluginNodeSetting[data-key="particles"] [data-field="setting"]'), skip: 'quickCalculations',
        node: values.node, settings: Object.freeze({ particles: values.particles, batches: values.batches }),
        done: ({ document }) => quickCalculations(document)
    },
    {
        id: 'live',
        get title() { return t('tutorials.runOpenmcLive.live.title'); },
        get text() { return t('tutorials.runOpenmcLive.live.text'); },
        target: (ui) => onCard(ui, '#nodeFittedVersion [data-use="live"]'), skip: 'chooseLive', node: values.node,
        done: ({ document }) => inUse(document) === 'live'
    },
    {
        id: 'run',
        get title() { return t('tutorials.runOpenmcLive.run.title'); },
        get text() { return t('tutorials.runOpenmcLive.run.text', { runSeconds: values.runSeconds }); },
        target: (ui) => (ui.runDialogOpen ? '#startRun' : '#runButton'), skip: 'runModel', runSeconds: values.runSeconds, waitSeconds: values.waitSeconds,
        // Done when the run has finished: a live run's results are on screen from its first calculation, minutes before its last.
        done: ({ ui }) => ui.runModel !== null
    },
    {
        id: 'compare',
        get title() { return t('tutorials.runOpenmcLive.compare.title'); },
        get text() { return t('tutorials.runOpenmcLive.compare.text'); },
        target: (ui) => (ui.fittedCompareOpen ? '#fittedCompareRun' : ui.resultsOpen ? '#closeResults' : onCard(ui, '#nodeFittedVersion .fittedVersionCompare')),
        skip: 'compareFitted', node: values.node, waitSeconds: values.waitSeconds,
        done: ({ ui }) => ui.fittedCompared
    },
    {
        id: 'finish',
        get title() { return t('tutorials.runOpenmcLive.finish.title'); },
        get text() { return t('tutorials.runOpenmcLive.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.runOpenmcLive.finish.next'); }, done: () => false
    }
]);

export const runOpenmcLive = Object.freeze({
    id: 'runOpenmcLive',
    get title() { return t('tutorials.runOpenmcLive.title'); },
    get summary() { return t('tutorials.runOpenmcLive.summary'); },
    minutes: 25,
    area: 'modelling',
    tags: ['openmc', 'monte carlo', 'reactor', 'nuclear', 'krusty', 'plugin', 'extension', 'fitted version', 'live', 'solver', 'python'],
    start: { from: 'example', example: 'papers/krustyFreeRun.kjt' },
    editions: ['desktop'],
    // The folder the person puts beside their project, which the main process shows or copies (only those the shipped tutorials list),
    // and the Python module it checks the providers' Python for.
    pluginSamples: [values.sample],
    pythonModules: [values.module],
    steps
});
