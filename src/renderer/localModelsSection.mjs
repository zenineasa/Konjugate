/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Settings › Model assistant › Run a model on this computer (docs/proposals/suggestedLocalModels.md): whether Ollama is
// running, with a link to its website if not (the app never downloads it); the suggested models, each downloaded
// through Ollama and then used in one click; and Hugging Face, searched for any other model Ollama can pull. What it
// shows is drawn from what Ollama says each time the page opens, and from pulls in progress, which go on when Settings
// is closed. `api` is window.localModels (absent in the web edition). `endpoint()` is the Ollama endpoint to use ('' for
// Ollama's default), `inUse()` the Ollama model the assistant uses now, if any, and `useModel({ model, title, think,
// timeoutSeconds })` makes the assistant use a model Ollama has.

import { formatBytes, huggingFaceOllamaName, memoryFit, memoryForFile, suggestedLocalModels } from '../suggestedLocalModels.mjs';
import { formatNumber, localizedMessage, t } from '../i18n.mjs';

export function createLocalModelsSection({ root, api, endpoint = () => '', inUse = () => null, useModel, platform = '' }) {
    const find = (selector) => root.querySelector(selector);
    let status = null;
    let checking = null;
    const pulls = new Map();
    const failures = new Map();
    let chosenRepository = null;
    let files = [];

    const has = (model) => Boolean(status?.models?.some((entry) => entry.name.toLowerCase() === model.toLowerCase()
        || entry.name.toLowerCase() === `${model.toLowerCase()}:latest`));
    const setState = (text) => { find('#localModelsState').textContent = text; };

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // The control for one model: Download (with its progress and Stop while it runs), Use it, or In use.
    // `primary`: the suggested models' actions stand out; a file found on Hugging Face is offered plainly.
    function actionFor(model, onUse, { primary = true } = {}) {
        const box = element('div', 'localModelAction');
        const pull = pulls.get(model);
        if (pull) {
            const progress = element('progress');
            progress.max = 1;
            if (pull.total > 0) progress.value = pull.completed / pull.total;
            progress.setAttribute('aria-label', t('settings.local.downloadingModel', { model }));
            const text = element('small', 'localModelProgressText', pull.total > 0
                ? t('settings.local.progress', { done: formatBytes(pull.completed), total: formatBytes(pull.total) }) : pull.status || t('settings.local.starting'));
            const stop = element('button', 'settingsButton', t('settings.tools.stop'));
            stop.type = 'button';
            stop.dataset.localModelStop = model;
            stop.addEventListener('click', () => api.cancelPull(model));
            box.append(progress, text, stop);
            return box;
        }
        const button = element('button', primary ? 'settingsButton primary' : 'settingsButton');
        button.type = 'button';
        if (inUse()?.toLowerCase() === model.toLowerCase() && has(model)) {
            button.textContent = t('settings.inUse');
            button.disabled = true;
            button.className = 'settingsButton';
        } else if (has(model)) {
            button.textContent = t('settings.useIt');
            button.dataset.localModelUse = model;
            button.addEventListener('click', async () => {
                button.disabled = true;
                try { await onUse(); } finally { render(); }
            });
        } else {
            button.textContent = t('settings.local.download');
            button.dataset.localModelDownload = model;
            button.addEventListener('click', () => download(model));
        }
        box.append(button);
        if (failures.has(model)) box.append(element('small', 'localModelError', failures.get(model)));
        return box;
    }

    async function download(model) {
        failures.delete(model);
        pulls.set(model, { completed: 0, total: 0, status: t('settings.local.starting') });
        render();
        const result = await api.pull(endpoint(), model);
        pulls.delete(model);
        if (!result.ok) failures.set(model, result.error?.message ?? t('settings.local.downloadFailed'));
        await check();
    }

    function renderCards() {
        const cards = find('#localModelsCards');
        cards.replaceChildren(...suggestedLocalModels.map((suggestion) => {
            const card = element('article', 'localModelCard');
            card.dataset.localModel = suggestion.model;
            const heading = element('div', 'localModelHeading');
            heading.append(element('strong', '', suggestion.title), element('span', 'localModelBadge', suggestion.badge));
            const facts = element('small', 'localModelFacts', t('settings.local.facts', { size: formatBytes(suggestion.downloadBytes), memory: Math.round(suggestion.memoryBytes / 2 ** 30) }));
            card.append(heading, element('p', '', suggestion.description), facts);
            const fit = memoryFit(suggestion.memoryBytes, status?.totalMemory);
            if (!fit.fits) card.append(element('small', 'localModelFit', fit.note));
            // Only the recommended model's button stands out: one prominent action on the page.
            card.append(actionFor(suggestion.model, () => useModel({
                model: suggestion.model, title: suggestion.title, ...suggestion.configuration
            }), { primary: suggestion === suggestedLocalModels[0] }));
            return card;
        }));
    }

    function renderFiles() {
        const results = find('#huggingFaceResults');
        const header = element('div', 'huggingFaceChosen');
        const back = element('button', 'settingsButton', t('settings.localModels.backToResults'));
        back.type = 'button';
        back.addEventListener('click', () => { chosenRepository = null; search(); });
        const open = element('button', 'settingsButton', t('settings.local.openOnHuggingFace'));
        open.type = 'button';
        open.addEventListener('click', () => api.openPage(chosenRepository.repository));
        header.append(back, element('strong', '', chosenRepository.repository), open);
        const rows = files.map((file) => {
            const name = huggingFaceOllamaName(chosenRepository.repository, file.quantization);
            const row = element('div', 'huggingFaceFile');
            row.dataset.huggingFaceFile = name;
            const fit = memoryFit(memoryForFile(file.size ?? 0), status?.totalMemory);
            const label = element('span', '', file.quantization);
            const details = element('small', '', `${formatBytes(file.size)}${fit.fits ? '' : ` · ${t('settings.localModels.wontFit')}`}`);
            const shortName = chosenRepository.repository.split('/').pop().replace(/-GGUF$/i, '');
            row.append(label, details, actionFor(name, () => useModel({ model: name, title: `${shortName} ${file.quantization}`, think: null, timeoutSeconds: 180 }), { primary: false }));
            return row;
        });
        results.replaceChildren(header, ...(chosenRepository.license ? [element('small', 'huggingFaceLicense', t('settings.local.licence', { licence: chosenRepository.license }))] : []), ...rows);
        find('#huggingFaceStatus').textContent = files.length ? '' : t('settings.local.noGguf');
    }

    let lastResults = [];
    function renderResults() {
        if (chosenRepository) { renderFiles(); return; }
        find('#huggingFaceResults').replaceChildren(...lastResults.map((result) => {
            const button = element('button', 'huggingFaceResult');
            button.type = 'button';
            button.dataset.huggingFaceRepository = result.repository;
            button.append(element('strong', '', result.repository), element('small', '', `${t('settings.localModels.downloads', { count: result.downloads, n: formatNumber(result.downloads) })}${result.license ? ` · ${result.license}` : ''}`));
            button.addEventListener('click', () => choose(result));
            return button;
        }));
    }

    async function search() {
        const query = find('#huggingFaceSearch').value;
        find('#huggingFaceStatus').textContent = t('settings.local.searching');
        try {
            lastResults = await api.searchHuggingFace(query);
            find('#huggingFaceStatus').textContent = lastResults.length ? '' : t('settings.local.noneFound');
        } catch (error) {
            lastResults = [];
            find('#huggingFaceStatus').textContent = localizedMessage(error);
        }
        renderResults();
    }

    async function choose(result) {
        chosenRepository = result;
        files = [];
        find('#huggingFaceStatus').textContent = t('settings.local.readingFiles');
        find('#huggingFaceResults').replaceChildren();
        try {
            files = await api.huggingFaceFiles(result.repository);
            renderFiles();
        } catch (error) {
            find('#huggingFaceStatus').textContent = localizedMessage(error);
        }
    }

    function render() {
        if (!api) {
            find('#localModelsDesktopOnly').hidden = false;
            for (const id of ['#localModelsMissing', '#localModelsCards', '#huggingFaceBrowser']) find(id).hidden = true;
            setState('');
            return;
        }
        const running = Boolean(status?.running);
        find('#localModelsMissing').hidden = !status || running;
        find('#localModelsLinuxNote').hidden = platform !== 'linux';
        find('#localModelsCards').hidden = !running;
        find('#huggingFaceBrowser').hidden = !running;
        setState(!status ? t('settings.local.lookingForOllama') : running ? (status.version ? t('settings.local.ollamaRunningVersion', { version: status.version }) : t('settings.local.ollamaRunning')) : t('settings.local.ollamaStopped'));
        find('#localModelsState').classList.toggle('stopped', Boolean(status) && !running);
        find('#localModelsState').dataset.state = !status ? 'looking' : running ? 'running' : 'stopped';
        if (running) {
            renderCards();
            if (find('#huggingFaceBrowser').open) renderResults();
        }
    }

    // Asks Ollama again what it has. Several asks at once share one.
    async function check() {
        if (!api) { render(); return; }
        checking ??= (async () => {
            try {
                status = await api.status(endpoint());
                for (const model of status.pulling ?? []) if (!pulls.has(model)) pulls.set(model, { completed: 0, total: 0, status: t('settings.local.downloading') });
            } catch (error) {
                status = { running: false, models: [], error: localizedMessage(error) };
            } finally {
                checking = null;
            }
        })();
        await checking;
        render();
    }

    if (api) {
        api.onPullProgress((progress) => {
            if (progress.finished) {
                pulls.delete(progress.model);
                if (progress.status === 'failed' && progress.error) failures.set(progress.model, progress.error);
                check();
                return;
            }
            pulls.set(progress.model, progress);
            if (root.isConnected && !root.closest('[hidden]')) render();
        });
        find('#openOllamaPage').addEventListener('click', () => api.openPage('ollama'));
        find('#checkOllamaAgain').addEventListener('click', () => { status = null; render(); check(); });
        find('#huggingFaceSearchButton').addEventListener('click', () => { chosenRepository = null; search(); });
        find('#huggingFaceSearch').addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            chosenRepository = null;
            search();
        });
        find('#huggingFaceBrowser').addEventListener('toggle', () => {
            if (find('#huggingFaceBrowser').open && !lastResults.length && !chosenRepository) search();
        });
    }

    return Object.freeze({ check, render, get status() { return status; } });
}
