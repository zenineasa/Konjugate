// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// Every number the app only shows, as docs/proposals/numberDisplay.md has it: one way to write it, every digit on demand, and the
// reader's choice of how many digits. A shown number has the significant digits of the Digits shown setting (6 unless the reader
// chose otherwise, 3 to 15), no padding zeros, scientific notation outside 0.001 to 1,000,000 (1.06931 × 10⁻⁵), and the language's
// decimal separator. Its exact value, every digit JavaScript holds, is kept beside it: as the element's tooltip, in a popover a tap,
// a click or Enter opens, for copying and for screen readers. Fields, equations, code, files and exports never come through here:
// they keep every digit and a dot.

import { decimalSeparator, t } from '../i18n.mjs';

export const defaultDigits = 6;
export const fewestDigits = 3;
export const mostDigits = 15;
export const digitsShownKey = 'konjugate.digitsShown';

const superscripts = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const listeners = new Set();
let digits = null;

// A stored or given number of digits, or the default for anything that is not a whole number from 3 to 15.
export function validDigits(value) {
    const number = Number(value);
    return Number.isInteger(number) && number >= fewestDigits && number <= mostDigits ? number : defaultDigits;
}

// The Digits shown setting. A preference of the app, kept in the window's storage, which every window of the desktop app (all
// loaded from file://) and every tab of the web edition share; with no storage (Node, storage blocked), the default.
export function digitsShown() {
    if (digits === null) {
        try { digits = validDigits(globalThis.localStorage?.getItem(digitsShownKey) ?? defaultDigits); } catch { digits = defaultDigits; }
    }
    return digits;
}

export function setDigitsShown(value) {
    digits = validDigits(value);
    try { globalThis.localStorage?.setItem(digitsShownKey, String(digits)); } catch { /* storage blocked: for this window only */ }
    for (const listener of listeners) listener(digits);
    return digits;
}

// Called with the new number of digits when the setting changes, in this window or another (the storage event). Returns a function
// that stops it.
export function onDigitsShownChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== digitsShownKey && event.key !== null) return;
    digits = null;
    const now = digitsShown();
    for (const listener of listeners) listener(now);
});

const withSeparator = (text) => {
    const separator = decimalSeparator();
    return separator === '.' ? text : text.replace('.', separator);
};

// A number as it is shown, without its unit: the setting's significant digits (or `count`), scientific notation outside
// [0.001, 1,000,000), the language's decimal separator.
export function formatStateNumber(value, count = digitsShown()) {
    const number = Number(value);
    if (!Number.isFinite(number)) return String(number);
    if (number === 0) return '0';
    // Any count from 1 to 17 a caller asks for; the setting itself stays within 3 to 15.
    const precision = Math.min(17, Math.max(1, Math.round(Number(count)) || defaultDigits));
    // The notation is chosen by the number as rounded: 999999.7 at six digits is a million, written as numbers that size are, and
    // 0.0009999999 is 0.001.
    const rounded = Number(number.toPrecision(precision));
    const size = Math.abs(rounded);
    if (size >= 1e-3 && size < 1e6) return withSeparator(String(rounded));
    const [mantissa, exponent] = number.toExponential(precision - 1).split('e');
    return `${withSeparator(String(Number(mantissa)))} × 10${[...String(Number(exponent))].map((character) => superscripts[character]).join('')}`;
}

// Plotly's layout.separators for the language: its decimal separator, then a grouping separator (which a tooltip's "g" format never
// uses), so a plot's tooltips and axes write numbers as the rest of the window does.
export function plotSeparators() {
    const separator = decimalSeparator();
    return separator === '.' ? '.,' : `${separator}\u202f`;
}

// Every digit, as JavaScript writes the number (the shortest text that reads back as the same number), with the language's
// decimal separator.
export function exactNumberText(value) {
    const number = Number(value);
    return Number.isFinite(number) ? withSeparator(String(number)) : String(number);
}

// A unit as it is written after a number: none for a dimensionless quantity, which an FMU says as "1" ("0.53", not "0.53 1"). The unit
// kept in the model is left as it is.
export function shownUnit(unit) {
    const text = String(unit ?? '').trim();
    return text === '1' ? '' : text;
}

// A number shown: { text, exact, copy }. text and exact carry the unit; copy is every digit with a dot and no unit, as any field
// accepts it in any language.
export function displayNumber(value, { unit = '', digits: count } = {}) {
    const suffix = shownUnit(unit) ? ` ${shownUnit(unit)}` : '';
    const number = Number(value);
    return { text: `${formatStateNumber(number, count)}${suffix}`, exact: `${exactNumberText(number)}${suffix}`, copy: String(number) };
}

// The label's text and its tooltip: { text, exact }, each with the unit. Kept for the callers that only need those two.
export function stateValueText(value, unit = '') {
    const { text, exact } = displayNumber(value, { unit });
    return { text, exact };
}

// ---- Shown numbers in the page -------------------------------------------------------------------------------------------

const escapeAttribute = (text) => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// The markup of a shown number: its text, with its exact value as the tooltip and the screen reader's description, focusable so a
// keyboard reaches its popover. A number whose text is already exact is written plainly, with no tooltip or popover to offer.
export function shownNumberHtml(value, unit = '') {
    const { text, exact, copy } = displayNumber(value, { unit });
    if (text === exact) return escapeAttribute(text);
    return `<span class="shownNumber" tabindex="0" title="${escapeAttribute(exact)}" aria-description="${escapeAttribute(exact)}" data-copy="${escapeAttribute(copy)}">${escapeAttribute(text)}</span>`;
}

// The same as an element, for code that builds the page node by node.
export function shownNumberElement(value, unit = '', documentRef = globalThis.document) {
    const { text, exact, copy } = displayNumber(value, { unit });
    const element = documentRef.createElement('span');
    element.textContent = text;
    if (text !== exact) {
        element.className = 'shownNumber';
        element.tabIndex = 0;
        element.title = exact;
        element.setAttribute('aria-description', exact);
        element.dataset.copy = copy;
    }
    return element;
}

// A translated sentence with shown numbers in it, as markup: each value in `numbers` ({ name: { value, unit } }) is written as
// shownNumberHtml writes it, the rest of the sentence escaped.
export function sentenceWithNumbersHtml(key, values = {}, numbers = {}) {
    const marks = Object.keys(numbers).map((name, index) => [name, `\u2063${index}\u2063`]);
    let text = escapeAttribute(t(key, { ...values, ...Object.fromEntries(marks) }));
    for (const [name, mark] of marks) text = text.replace(mark, shownNumberHtml(numbers[name].value, numbers[name].unit));
    return text;
}

// Once for each window: the popover a tap, a click or Enter on a shown number opens, with its exact value and Copy, and copying a
// selection that lies within one shown number copies its exact value.
export function installShownNumbers(documentRef = globalThis.document) {
    if (!documentRef || documentRef.shownNumbersInstalled) return;
    documentRef.shownNumbersInstalled = true;
    let popover = null;
    const close = () => { popover?.remove(); popover = null; };
    const copyText = async (text, button) => {
        try {
            await navigator.clipboard.writeText(text);
            button.textContent = t('common.copied');
        } catch {
            button.textContent = t('common.copy');
        }
    };
    const open = (target) => {
        close();
        popover = documentRef.createElement('div');
        popover.className = 'shownNumberPopover';
        popover.setAttribute('role', 'dialog');
        popover.setAttribute('aria-label', t('common.exactValue'));
        const label = documentRef.createElement('small');
        label.textContent = t('common.exactValue');
        const value = documentRef.createElement('output');
        value.textContent = target.title;
        const button = documentRef.createElement('button');
        button.type = 'button';
        button.textContent = t('common.copy');
        button.addEventListener('click', (event) => { event.stopPropagation(); void copyText(target.dataset.copy ?? '', button); });
        popover.append(label, value, button);
        documentRef.body.append(popover);
        const box = target.getBoundingClientRect();
        const width = popover.offsetWidth;
        popover.style.left = `${Math.max(4, Math.min(box.left, documentRef.documentElement.clientWidth - width - 4))}px`;
        popover.style.top = `${box.bottom + 4 + popover.offsetHeight > documentRef.documentElement.clientHeight ? box.top - popover.offsetHeight - 4 : box.bottom + 4}px`;
        button.focus({ preventScroll: true });
    };
    documentRef.addEventListener('click', (event) => {
        const target = event.target instanceof Element ? event.target.closest('.shownNumber') : null;
        if (popover && event.target instanceof Node && popover.contains(event.target)) return;
        if (target) open(target);
        else close();
    });
    documentRef.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && popover) { close(); event.stopPropagation(); return; }
        const target = event.target instanceof Element && event.target.classList.contains('shownNumber') ? event.target : null;
        if (target && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); open(target); }
    }, true);
    documentRef.addEventListener('scroll', close, true);
    documentRef.addEventListener('copy', (event) => {
        const selection = documentRef.getSelection?.();
        if (!selection || selection.isCollapsed) return;
        const within = (node) => (node instanceof Element ? node : node?.parentElement)?.closest?.('.shownNumber');
        const start = within(selection.anchorNode);
        if (!start || start !== within(selection.focusNode) || !start.dataset.copy) return;
        event.clipboardData?.setData('text/plain', start.dataset.copy);
        event.preventDefault();
    });
}
