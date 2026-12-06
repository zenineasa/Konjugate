/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What a person sees before an AI agent runs a project that holds native code (docs/proposals/mcpServer.md, stage 3): each program
// with its code, each installed plugin provider and FMU by what identifies it, and where each is used, with Run it and Don't run. A
// program runs with the person's access to their computer, so nothing of it is hidden behind the agent's word for it.

import { joinList, t } from '../i18n.mjs';

const kindWords = {
    get cpp() { return t('assistant.agent.run.kind.cpp'); },
    get python() { return t('assistant.agent.run.kind.python'); },
    get plugin() { return t('assistant.agent.run.kind.plugin'); },
    get fmu() { return t('assistant.agent.run.kind.fmu'); }
};

function placeWords(place) {
    if (place.kind === 'sourceTerm') return t('assistant.agent.run.place.sourceTerm', { name: place.name, state: place.state });
    if (place.kind === 'edge') return t('assistant.agent.run.place.edge', { name: place.name });
    return t('assistant.agent.run.place.node', { name: place.name });
}

function text(tag, content, className = '') {
    const element = document.createElement(tag);
    element.textContent = content;
    if (className) element.className = className;
    return element;
}

function partElement(part, open) {
    const details = document.createElement('details');
    details.className = 'agentRunPart';
    details.open = open;
    details.append(text('summary', `${kindWords[part.kind]} · ${joinList(part.places.map(placeWords))}`));
    if (part.kind === 'plugin') details.append(text('p', t('assistant.agent.run.plugin', part.plugin)));
    else if (part.kind === 'fmu') details.append(text('p', part.fmu.sha256 ? t('assistant.agent.run.fmuKept', part.fmu) : t('assistant.agent.run.fmu', part.fmu)));
    else details.append(text('pre', part.source || t('assistant.agent.run.noSource')));
    return details;
}

// Resolves true when the person chooses Run it; false when they choose Don't run or dismiss it, or when `signal` aborts (the agent gave
// up waiting), which closes it.
export function reviewAgentRun({ agent, project, parts, signal }) {
    return new Promise((resolve) => {
        const dialog = document.createElement('dialog');
        dialog.className = 'passwordDialog agentRunDialog';
        const form = document.createElement('form');
        form.method = 'dialog';
        form.append(
            text('span', t('assistant.agent.run.kicker'), 'contextKicker'),
            text('strong', t('assistant.agent.run.title', { agent, project })),
            text('p', t('assistant.agent.run.intro', { agent }))
        );
        const list = document.createElement('div');
        list.className = 'agentRunParts';
        // One part is open to read; several are listed closed, each opened to read it.
        list.append(...parts.map((part) => partElement(part, parts.length === 1)));
        form.append(list, text('p', t('assistant.agent.run.again')));
        const footer = document.createElement('footer');
        const refuse = text('button', t('assistant.agent.run.refuse'));
        refuse.type = 'button';
        const agree = text('button', t('assistant.agent.run.agree'), 'doneButton');
        agree.type = 'submit';
        footer.append(refuse, agree);
        form.append(footer);
        dialog.append(form);
        let answer = false;
        const withdraw = () => dialog.close();
        refuse.addEventListener('click', () => dialog.close());
        form.addEventListener('submit', () => { answer = !signal?.aborted; });
        signal?.addEventListener('abort', withdraw, { once: true });
        dialog.addEventListener('close', () => {
            signal?.removeEventListener('abort', withdraw);
            dialog.remove();
            resolve(answer);
        });
        document.body.append(dialog);
        dialog.showModal();
        // Not the default: running is the choice that needs a reason.
        refuse.focus();
    });
}
