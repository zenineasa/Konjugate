/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The language the interaction scenarios run in (docs/proposals/i18n.md, "Tests"). English by default, forced whatever the
// computer's language (the desktop runner starts the app with --lang=en, the web runner gives the browser en-US), since the
// scenarios check English words. KONJUGATE_INTERACTION_LANG=en-XA, ja-XA, x-dot (src/pseudoLanguages.mjs) or a language the app
// has runs them in that language instead, as npm run test:interaction:pseudo does: then the checks that compare words
// cannot hold, so an assertion that fails is recorded and the scenario goes on; and after each scenario the window is
// looked over for text still in English (in a pseudo-language), text cut off and text overlapping, and a screenshot of
// every window is kept. That run reports and does not fail.

export const interactionLanguage = process.env.KONJUGATE_INTERACTION_LANG || 'en';
export const inAnotherLanguage = interactionLanguage !== 'en';
// The pseudo-languages, by their codes (src/pseudoLanguages.mjs); auditPage, which runs in the page, repeats the test.
const isPseudo = (language) => /^[a-z]{2}-XA$/.test(language) || language === 'x-dot';
export const inPseudoLanguage = isPseudo(interactionLanguage);

// `base` (node:assert/strict), with a failed assertion handed to `record(error)` instead of thrown.
export function softAssert(base, record) {
    const soften = (check) => (...args) => {
        try {
            return check(...args);
        } catch (error) {
            if (error?.code !== 'ERR_ASSERTION') throw error;
            record(error);
            return undefined;
        }
    };
    const softenAsync = (check) => async (...args) => {
        try {
            return await check(...args);
        } catch (error) {
            if (error?.code !== 'ERR_ASSERTION') throw error;
            record(error);
            return undefined;
        }
    };
    const soft = soften(base);
    for (const [name, value] of Object.entries(base)) {
        if (name === 'AssertionError' || name === 'strict' || typeof value !== 'function') soft[name] = value;
        else soft[name] = name === 'rejects' || name === 'doesNotReject' ? softenAsync(value) : soften(value);
    }
    soft.strict = soft;
    return soft;
}

// Run in the page: what a person would see wrong there in this language. { untranslated, clipped, overlapping }, each a
// list of { text, where } (where: a short path of tag, id and class), at most `limit` of each.
export function auditPage(language, limit = 40) {
    const pseudo = /^[a-z]{2}-XA$/.test(language) || language === 'x-dot';
    const visible = (element) => {
        if (!element.isConnected) return false;
        const style = getComputedStyle(element);
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
        // What a closed <details> holds besides its summary is not drawn, though the browser still gives it a box.
        const closed = element.parentElement?.closest('details:not([open])');
        if (closed && !closed.querySelector(':scope > summary')?.contains(element)) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
    };
    const where = (element) => {
        const parts = [];
        for (let node = element; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
            const name = node.tagName.toLowerCase();
            parts.unshift(node.id ? `${name}#${node.id}` : `${name}${node.classList.length ? `.${[...node.classList].slice(0, 2).join('.')}` : ''}`);
            if (node.id) break;
        }
        return parts.join(' > ');
    };
    const ownText = (element) => [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join('').replace(/\s+/g, ' ').trim();
    // Not the app's words: what a person typed or a model holds, code, equations, plots and the canvas.
    const notWords = 'input, textarea, select, option, script, style, code, pre, svg, canvas, math-field, .cm-editor, [contenteditable="true"], .documentTitle';
    const elements = [...document.querySelectorAll('body *')].filter((element) => !element.closest(notWords) && visible(element));

    // A pseudo-language changes every letter of a translated message; English words without one are still hard-coded. In
    // x-dot a translated message is only "·", so any word at all is.
    const untranslated = [];
    if (pseudo) {
        const seen = new Set();
        const marked = language === 'en-XA' ? /[À-ɏḀ-ỿ]/ : language === 'ja-XA' ? /[぀-ヿ㐀-鿿]/ : /(?!)/;
        const texts = (element) => [ownText(element), ...['title', 'placeholder', 'aria-label', 'data-tooltip'].map((name) => element.getAttribute(name) ?? '')];
        for (const element of elements) {
            for (const text of texts(element)) {
                // Names stay as they are in every language, so a name alone is not English left over.
                const words = text.replace(/\b(?:Konjugate|FMU|FMI|OPC UA|MQTT|Ollama|Claude|OpenRouter|GitHub|Plotly|MathLive)\b/g, '');
                if (!/[A-Za-z]{3,}/.test(words) || marked.test(text) || seen.has(text)) continue;
                seen.add(text);
                untranslated.push({ text: text.slice(0, 120), where: where(element) });
            }
        }
    }

    // Cut off: a box that hides what does not fit, with text wider or taller than it.
    const clipped = [];
    for (const element of elements) {
        if (!element.textContent.trim()) continue;
        const style = getComputedStyle(element);
        const hidesX = ['hidden', 'clip'].includes(style.overflowX) || style.textOverflow === 'ellipsis';
        const hidesY = ['hidden', 'clip'].includes(style.overflowY);
        const wide = hidesX && element.scrollWidth > element.clientWidth + 1;
        const tall = hidesY && element.scrollHeight > element.clientHeight + 2 && element.clientHeight > 0;
        // A surface of placed things (the canvas's labels) holds no text of its own: what lies past its edge is panned away, not cut off.
        const surface = !ownText(element) && element.children.length && [...element.children].every((child) => ['absolute', 'fixed'].includes(getComputedStyle(child).position));
        // Only the innermost such box, so one long label is one finding.
        if ((wide || tall) && !surface && ![...element.children].some((child) => child.scrollWidth > child.clientWidth + 1)) {
            clipped.push({ text: element.textContent.replace(/\s+/g, ' ').trim().slice(0, 120), where: where(element), by: wide ? 'width' : 'height' });
        }
    }

    // Overlapping: two pieces of text drawn over each other within the same layer (a dialog over the page is not one).
    const layerOf = (element) => {
        for (let node = element.parentElement; node; node = node.parentElement) {
            if (node.matches('dialog, [role="dialog"], [popover]')) return node;
            const position = getComputedStyle(node).position;
            if (position === 'fixed' || position === 'absolute' || position === 'sticky') return node;
        }
        return document.body;
    };
    // The part of the window an element can show: its own box, within every box around it that hides what lies outside it
    // (a list scrolled under its page's title is not drawn there).
    const shownIn = (element) => {
        const box = element.getBoundingClientRect();
        let shown = { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
        for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
            const around = node.getBoundingClientRect();
            shown = { left: Math.max(shown.left, around.left), right: Math.min(shown.right, around.right), top: Math.max(shown.top, around.top), bottom: Math.min(shown.bottom, around.bottom) };
        }
        return shown;
    };
    // A face of a 3D shape that hides its back (the view cube's) is drawn only while it faces the viewer, so two such faces'
    // flat boxes meeting says nothing.
    const threeDFace = (element) => { for (let node = element; node; node = node.parentElement) if (getComputedStyle(node).backfaceVisibility === 'hidden') return true; return false; };
    const leaves = elements.filter((element) => ownText(element) && !threeDFace(element)).slice(0, 1500).map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        // Each line's own box: a span wrapping over two lines has a bounding box wider than its text.
        // Trimmed to the element's own box, so text it hides (cut off, reported above) is not counted as drawn over another.
        const own = shownIn(element);
        const boxes = [...range.getClientRects()].map((box) => ({ left: Math.max(box.left, own.left), right: Math.min(box.right, own.right), top: Math.max(box.top, own.top), bottom: Math.min(box.bottom, own.bottom) }))
            .filter((box) => box.right - box.left > 0 && box.bottom - box.top > 0);
        return { element, boxes, layer: layerOf(element) };
    }).filter(({ boxes }) => boxes.length);
    const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3;
    const overlapping = [];
    for (let first = 0; first < leaves.length && overlapping.length < limit; first++) {
        for (let second = first + 1; second < leaves.length; second++) {
            const a = leaves[first];
            const b = leaves[second];
            if (a.layer !== b.layer || a.element.contains(b.element) || b.element.contains(a.element)) continue;
            if (a.boxes.some((box) => b.boxes.some((other) => meet(box, other)))) {
                overlapping.push({ text: `${ownText(a.element).slice(0, 50)} / ${ownText(b.element).slice(0, 50)}`, where: `${where(a.element)} / ${where(b.element)}` });
                break;
            }
        }
    }
    return { untranslated: untranslated.slice(0, limit), clipped: clipped.slice(0, limit), overlapping, counts: { untranslated: untranslated.length, clipped: clipped.length, overlapping: overlapping.length } };
}

// The report of a run in another language, as markdown: per scenario, how it went, the checks recorded, and the findings.
export function languageReport(language, scenarios) {
    const total = (kind) => scenarios.reduce((sum, scenario) => sum + (scenario.audit?.counts?.[kind] ?? 0), 0);
    const lines = [
        `# Interaction scenarios in ${language}`,
        '',
        `${scenarios.length} scenarios; checks that did not hold (words, mostly): ${scenarios.reduce((sum, scenario) => sum + scenario.checks.length, 0)}; text still in English: ${total('untranslated')}; cut off: ${total('clipped')}; overlapping: ${total('overlapping')}. Screenshots are in screenshots/.`,
        ''
    ];
    for (const scenario of scenarios) {
        lines.push(`## ${scenario.name}`, '', `${scenario.status}${scenario.message ? `: ${scenario.message}` : ''}`, '');
        if (scenario.checks.length) lines.push(`Checks that did not hold: ${scenario.checks.length}`, '');
        for (const [kind, title] of [['untranslated', 'Still in English'], ['clipped', 'Cut off'], ['overlapping', 'Overlapping']]) {
            const found = scenario.audit?.[kind] ?? [];
            if (!found.length) continue;
            lines.push(`**${title}** (${scenario.audit.counts[kind]})`, '');
            for (const item of found) lines.push(`- \`${item.where}\`: ${item.text.replaceAll('\n', ' ')}${item.by ? ` (${item.by})` : ''}`);
            lines.push('');
        }
        if (scenario.auditError) lines.push(`(The window could not be looked over: ${scenario.auditError})`, '');
    }
    return `${lines.join('\n')}\n`;
}

// The name each scenario's screenshots begin with in a run's screenshots/ (the index-th scenario looked over, from 0).
export const screenshotPrefix = (index, name) => `${String(index + 1).padStart(3, '0')}-${name.replaceAll(/[^\w-]+/g, '-').slice(0, 60)}`;

// A language's run beside x-dot's, as markdown, for its reviewer to skim (docs/translating.md, "Looking at the screens"): per
// scenario, what was found cut off or overlapping in the language and in x-dot (every message one "·", so whatever still has
// words there is not translatable), and links to both runs' screenshots. `language` and `dot`: their report.json
// ({ language, scenarios }, `dot` may be null); `screenshots`: { [code]: the files in its screenshots/ }; `directories`: { [code]:
// its run's directory, relative to where the report is written }.
export function skimReport(language, dot, screenshots, directories) {
    const runs = [language, dot].filter(Boolean);
    const shots = (report, name) => {
        const index = report.scenarios.findIndex((scenario) => scenario.name === name);
        if (index < 0) return [];
        const prefix = screenshotPrefix(index, name);
        return (screenshots[report.language] ?? []).filter((file) => file.startsWith(prefix)).sort()
            .map((file) => `[${file.slice(prefix.length).replace(/^-/, '').replace(/\.png$/, '') || 'window'}](${directories[report.language]}/screenshots/${encodeURIComponent(file)})`);
    };
    const findings = (report, name) => {
        const scenario = report.scenarios.find((candidate) => candidate.name === name);
        if (!scenario) return ['not run'];
        const lines = [];
        if (scenario.status !== 'passed') lines.push(`${scenario.status}${scenario.message ? `: ${scenario.message.split('\n')[0]}` : ''}`);
        for (const [kind, title] of [['clipped', 'cut off'], ['overlapping', 'overlapping'], ['untranslated', 'still in English']]) {
            for (const item of scenario.audit?.[kind] ?? []) lines.push(`${title}: \`${item.where}\` ${item.text.replaceAll('\n', ' ')}${item.by ? ` (${item.by})` : ''}`);
        }
        if (!scenario.audit) lines.push('not looked over');
        return lines;
    };
    const total = (report, kind) => report.scenarios.reduce((sum, scenario) => sum + (scenario.audit?.counts?.[kind] ?? 0), 0);
    const lines = [
        `# ${language.language} on screen${dot ? `, beside ${dot.language}` : ''}`,
        '',
        `Every scenario's windows in ${language.language}${dot ? ` and in ${dot.language}` : ''}, to look over: a word that does not fit or reads oddly where it stands, text cut off or overlapping (found ${runs.map((report) => `in ${report.language}: ${total(report, 'clipped')} cut off, ${total(report, 'overlapping')} overlapping`).join('; ')}).${dot ? ` In ${dot.language} every message is one "·": text with words there is not translatable yet.` : ''}`,
        ''
    ];
    const names = [...new Set(runs.flatMap((report) => report.scenarios.map((scenario) => scenario.name)))];
    for (const name of names) {
        lines.push(`## ${name}`, '');
        for (const report of runs) {
            const found = findings(report, name);
            const links = shots(report, name);
            lines.push(`**${report.language}**: ${links.length ? links.join(', ') : 'no screenshot'}${found.length ? '' : '; nothing found'}`, '');
            for (const item of found) lines.push(`- ${item}`);
            if (found.length) lines.push('');
        }
    }
    return `${lines.join('\n')}\n`;
}

// The pseudo-languages' runs side by side, as markdown: a row per scenario and a column per language, each cell what was
// found there ("3 English, 1 cut off", or "clean"), a scenario that did not finish marked so. `reports`: each language's
// report.json ({ language, scenarios }), in the order run.
export function pseudoSummary(reports) {
    const cell = (scenario) => {
        if (!scenario) return '—';
        const counts = scenario.audit?.counts ?? {};
        const found = [['untranslated', 'English'], ['clipped', 'cut off'], ['overlapping', 'overlapping']]
            .filter(([kind]) => counts[kind]).map(([kind, word]) => `${counts[kind]} ${word}`);
        const said = found.length ? found.join(', ') : scenario.audit ? 'clean' : 'not looked over';
        return scenario.status === 'passed' ? said : `${said} (${scenario.status})`;
    };
    const names = [...new Set(reports.flatMap((report) => report.scenarios.map((scenario) => scenario.name)))];
    const total = (report, kind) => report.scenarios.reduce((sum, scenario) => sum + (scenario.audit?.counts?.[kind] ?? 0), 0);
    const row = (cells) => `| ${cells.map((text) => String(text).replaceAll('|', '\\|')).join(' | ')} |`;
    return `${[
        '# Interaction scenarios in the pseudo-languages',
        '',
        'What each pseudo-language\'s run found, per scenario; each column\'s report (out/interaction-<language>/report.md) says what and where.',
        '',
        row(['Scenario', ...reports.map((report) => report.language)]),
        row(['---', ...reports.map(() => '---')]),
        ...names.map((name) => row([name, ...reports.map((report) => cell(report.scenarios.find((scenario) => scenario.name === name)))])),
        row(['**All**', ...reports.map((report) => `${total(report, 'untranslated')} English, ${total(report, 'clipped')} cut off, ${total(report, 'overlapping')} overlapping`)])
    ].join('\n')}\n`;
}
