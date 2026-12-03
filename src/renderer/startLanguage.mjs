/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A window's language, set before the window builds anything (docs/proposals/i18n.md, "How strings are looked up"):
// imported first by each window's own module. On the desktop, the main process has chosen the language and loaded its
// catalog before the window opened, and the preload hands both over at once (window.i18n.atStart()); the web edition's
// shim gives only the language, and its catalog is fetched here. The page's HTML is then put in that language
// (data-i18n, data-i18n-attr) and <html lang> set, which also picks the script's fonts (src/interface.css).
//
// Also the language picker, the same in its four places (the first-launch card, the web edition's first-steps card, the
// Welcome window's heading and Settings › General): every language, named "German (Deutsch)", one no person has yet
// checked with a small "unreviewed" set low beside it, "System language (…)" first, and Restart now once a change is
// waiting, since the app's words are set when a window opens. A native <select> cannot hold the small label, so the list
// is a button and a listbox of its own, worked by mouse or keyboard.

import { languageEntry, loadCatalog, messageIn, setLanguage, shownMessages, sourceLanguage, t, translateTree } from '../i18n.mjs';
import { pickerLanguages, pickerName } from '../languageChoice.mjs';

const fallback = { code: sourceLanguage, unreviewed: false, how: 'system', chosen: null, systemCode: sourceLanguage };
const given = window.i18n?.atStart?.() ?? null;
export const languageAtStart = { ...fallback, ...(given ?? {}) };
delete languageAtStart.messages;

if (languageAtStart.code !== sourceLanguage) {
    try {
        if (!languageEntry(languageAtStart.code)) throw new Error(`No language '${languageAtStart.code}'.`);
        const messages = given?.messages ?? shownMessages(languageAtStart.code, await loadCatalog(languageAtStart.code), { unreviewed: languageAtStart.unreviewed });
        setLanguage(languageAtStart.code, messages);
    } catch (error) {
        console.error('The language could not be loaded, so the window is in English:', error);
        Object.assign(languageAtStart, { code: sourceLanguage, unreviewed: false });
    }
}
document.documentElement.lang = languageAtStart.code;
translateTree(document);

// `element` saying `coming` (in language `code`, the one picked) above `current` (in the language Konjugate is in now), or `current`
// alone when the two say the same or `coming` could not be had.
function sayInBoth(element, code, coming, current) {
    const line = (text, className, lang = null) => {
        const span = element.ownerDocument.createElement('span');
        span.className = className;
        span.textContent = text;
        if (lang) span.lang = lang;
        return span;
    };
    if (!coming || coming === current) element.replaceChildren(line(current, 'languageSaid'));
    else element.replaceChildren(line(coming, 'languageSaid', code), line(current, 'languageSaidNow'));
}

// A language's name in the picker, with the small "unreviewed" beside it when no person has yet checked its translation.
function nameWithMark(document, label, unreviewed) {
    const name = document.createElement('span');
    name.className = 'languageName';
    name.textContent = label;
    if (!unreviewed) return [name];
    const mark = document.createElement('sub');
    mark.className = 'languageUnreviewed';
    mark.textContent = t('language.unreviewed');
    mark.title = t('language.unreviewedHint');
    return [name, mark];
}

// The picker: { element, button, list, value, choose(code) }. `api` is window.i18n (choose, restart); `onChosen(code)` is
// told of a change; `id` names the button. value is the code picked, '' for the system's language.
export function createLanguagePicker(document, { api = window.i18n, id = null, compact = false, onChosen = null } = {}) {
    const element = document.createElement('span');
    element.className = `languagePicker${compact ? ' compact' : ''}`;
    const holder = document.createElement('span');
    holder.className = 'languageList';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'languageButton';
    if (id) button.id = id;
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    const list = document.createElement('ul');
    list.className = 'languageOptions';
    list.setAttribute('role', 'listbox');
    list.tabIndex = -1;
    list.hidden = true;
    const listId = `${id ?? 'language'}Options${Math.random().toString(36).slice(2, 8)}`;
    list.id = listId;
    button.setAttribute('aria-controls', listId);
    list.setAttribute('aria-label', t('language.label'));
    const restart = document.createElement('button');
    restart.type = 'button';
    restart.className = 'languageRestart';
    restart.textContent = t('language.restartNow');
    restart.hidden = true;
    const note = document.createElement('small');
    note.className = 'languagePickerNote';
    note.hidden = true;

    const system = languageEntry(languageAtStart.systemCode) ?? languageEntry(sourceLanguage);
    const choices = [
        { code: '', label: t(api?.followsBrowser ? 'language.browser' : 'language.system', { language: pickerName(system) }), unreviewed: false },
        ...pickerLanguages().map((language) => ({ code: language.code, label: language.label, unreviewed: !language.reviewed }))
    ];
    const options = choices.map((choice, index) => {
        const option = document.createElement('li');
        option.setAttribute('role', 'option');
        option.id = `${listId}-${index}`;
        option.dataset.code = choice.code;
        option.append(...nameWithMark(document, choice.label, choice.unreviewed));
        return option;
    });
    list.append(...options);

    let value = (languageAtStart.how === 'argument' ? languageAtStart.code : languageAtStart.chosen) ?? '';
    if (!choices.some((choice) => choice.code === value)) value = '';
    let active = 0;
    let chosenCount = 0;
    const show = () => {
        const choice = choices.find((each) => each.code === value);
        button.replaceChildren(...nameWithMark(document, choice.label, choice.unreviewed));
        const named = { language: choice.label };
        button.setAttribute('aria-label', choice.unreviewed ? t('language.currentUnreviewed', named) : t('language.current', named));
        for (const option of options) option.setAttribute('aria-selected', String(option.dataset.code === value));
    };
    const highlight = (index) => {
        active = (index + options.length) % options.length;
        options.forEach((option, each) => option.classList.toggle('active', each === active));
        list.setAttribute('aria-activedescendant', options[active].id);
        // Scrolled within the list only: scrollIntoView would scroll the page too whenever the list reaches past it.
        const option = options[active];
        if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
        else if (option.offsetTop + option.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = option.offsetTop + option.offsetHeight - list.clientHeight;
    };
    // The list opens below the button, from its left edge, unless that would reach past the window: then from its right edge, or
    // above it when there is more room there, and never taller than the room it has, so the page never scrolls to show it.
    const place = () => {
        const view = document.defaultView;
        const margin = 8;
        list.classList.remove('opensLeftward', 'opensUpward');
        list.style.maxHeight = '';
        let box = list.getBoundingClientRect();
        if (box.right > view.innerWidth - margin) list.classList.add('opensLeftward');
        const anchor = button.getBoundingClientRect();
        const below = view.innerHeight - anchor.bottom - margin;
        const above = anchor.top - margin;
        if (box.height > below && above > below) list.classList.add('opensUpward');
        list.style.maxHeight = `${Math.max(120, Math.min(box.height, list.classList.contains('opensUpward') ? above : below) - 4)}px`;
    };
    const open = () => {
        list.hidden = false;
        place();
        button.setAttribute('aria-expanded', 'true');
        highlight(Math.max(0, choices.findIndex((choice) => choice.code === value)));
        list.focus({ preventScroll: true });
    };
    const close = (refocus = true) => {
        if (list.hidden) return;
        list.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        if (refocus) button.focus();
    };
    const choose = async (code) => {
        if (!choices.some((choice) => choice.code === code)) return;
        const changed = code !== value;
        value = code;
        show();
        if (!changed) return;
        const chosen = value || null;
        await api?.choose?.(chosen);
        const next = chosen ?? languageAtStart.systemCode;
        const waiting = next !== languageAtStart.code;
        const asked = ++chosenCount;
        if (waiting) {
            const entry = languageEntry(next) ?? { name: next, englishName: next };
            const current = { restart: t('language.restartNow'), note: t('language.appliesOnRestart', { language: pickerName(entry) }) };
            // Said in the language it is going to as well, first, for whoever cannot read the one Konjugate is in now: their own
            // language picked from a system language they do not read, or a language picked by mistake and picked back.
            let coming = null;
            try {
                const messages = shownMessages(next, await loadCatalog(next), { unreviewed: !entry.reviewed });
                coming = { restart: messageIn(next, messages, 'language.restartNow'), note: messageIn(next, messages, 'language.appliesOnRestart', { language: entry.name }) };
            } catch {
                // Its catalog could not be read: said in the current language only.
            }
            if (asked !== chosenCount) return;
            sayInBoth(restart, next, coming?.restart, current.restart);
            sayInBoth(note, next, coming?.note, current.note);
        }
        restart.hidden = !waiting;
        note.hidden = !waiting;
        onChosen?.(chosen);
    };
    show();

    button.addEventListener('click', () => (list.hidden ? open() : close()));
    button.addEventListener('keydown', (event) => {
        if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            open();
        }
    });
    list.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown') highlight(active + 1);
        else if (event.key === 'ArrowUp') highlight(active - 1);
        else if (event.key === 'Home') highlight(0);
        else if (event.key === 'End') highlight(options.length - 1);
        else if (event.key === 'Enter' || event.key === ' ') {
            close();
            choose(choices[active].code);
        } else if (event.key === 'Escape' || event.key === 'Tab') {
            close(event.key === 'Escape');
            if (event.key === 'Tab') return;
        } else return;
        event.preventDefault();
        event.stopPropagation();
    });
    list.addEventListener('click', (event) => {
        const option = event.target.closest?.('[role="option"]');
        if (!option) return;
        close();
        choose(option.dataset.code);
    });
    list.addEventListener('pointermove', (event) => {
        const index = options.indexOf(event.target.closest?.('[role="option"]'));
        if (index >= 0 && index !== active) highlight(index);
    });
    document.addEventListener('pointerdown', (event) => {
        if (!list.hidden && !holder.contains(event.target)) close(false);
    }, true);
    restart.addEventListener('click', async () => {
        restart.disabled = true;
        try {
            await api?.restart?.();
        } finally {
            restart.disabled = false;
        }
    });
    holder.append(button, list);
    element.append(holder, restart, note);
    return {
        element,
        button,
        list,
        get value() {
            return value;
        },
        choose
    };
}
