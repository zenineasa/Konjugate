/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "Ask the model assistant" (docs/proposals/tutorials.md), starting from the Thermal Management example: the assistant set up with a
// model (Ollama on the person's own computer, with a suggested model downloaded, or a cloud provider with their own key: only they can do
// that, so its skip opens the page and waits), a change asked for in plain words, its proposal read (each change listed, the whole checked
// by the engine before it is offered), and applied as one step that Undo takes back. Desktop only, as the assistant is.

import { t } from '../i18n.mjs';

export const askAssistantValues = Object.freeze({
    // What the person asks for, in their language: the assistant reads it as written. The skip types it in the language in use.
    get request() { return t('tutorials.askAssistant.value.request'); },
    nodesBefore: 3
});
const values = askAssistantValues;

// A proposal applied (whatever it changed), or the model grown by one.
const applied = (document, ui) => ui.assistantApplied || (document?.nodes ?? []).length > values.nodesBefore;

const steps = Object.freeze([
    {
        id: 'welcome',
        get title() { return t('tutorials.askAssistant.welcome.title'); },
        get text() { return t('tutorials.askAssistant.welcome.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.askAssistant.welcome.next'); }, done: () => true
    },
    {
        id: 'open',
        get title() { return t('tutorials.askAssistant.open.title'); },
        get text() { return t('tutorials.askAssistant.open.text'); },
        target: '#assistantButton', skip: 'openAssistant',
        done: ({ document, ui }) => ui.assistantOpen || applied(document, ui)
    },
    {
        id: 'setUp',
        get title() { return t('tutorials.askAssistant.setUp.title'); },
        get text() { return t('tutorials.askAssistant.setUp.text'); },
        target: (ui) => (ui.settingsOpen ? '#settingsClose' : '#assistantSetUpModel'), skip: 'openAssistantSetup',
        done: ({ document, ui }) => ui.assistantReady || applied(document, ui)
    },
    {
        id: 'ask',
        get title() { return t('tutorials.askAssistant.ask.title'); },
        get text() { return t('tutorials.askAssistant.ask.text', { request: values.request }); },
        target: '#assistantPrompt', skip: 'askAssistant', get request() { return values.request; },
        done: ({ document, ui }) => ui.proposalReady || applied(document, ui)
    },
    {
        id: 'review',
        get title() { return t('tutorials.askAssistant.review.title'); },
        get text() { return t('tutorials.askAssistant.review.text'); },
        target: '#applyAssistantProposal', skip: 'applyAssistant', get request() { return values.request; },
        done: ({ document, ui }) => applied(document, ui)
    },
    {
        id: 'finish',
        get title() { return t('tutorials.askAssistant.finish.title'); },
        get text() { return t('tutorials.askAssistant.finish.text'); },
        advance: 'next', get nextLabel() { return t('tutorials.askAssistant.finish.next'); }, done: () => false
    }
]);

export const askAssistant = Object.freeze({
    id: 'askAssistant',
    get title() { return t('tutorials.askAssistant.title'); },
    get summary() { return t('tutorials.askAssistant.summary'); },
    minutes: 4,
    area: 'modelling',
    tags: ['assistant', 'AI', 'model assistant', 'language model', 'LLM', 'Ollama', 'local model', 'proposal', 'natural language', 'chat'],
    start: { from: 'example', example: 'thermalManagement.kjt' },
    editions: ['desktop'],
    steps
});
