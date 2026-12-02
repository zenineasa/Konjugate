/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Every number field of a window, read the same way in every language (docs/proposals/i18n.md, "Numbers, units and
// dates"): a field shows the dot and takes a comma as the decimal separator too. Fields are the browser's own
// <input type="number">, which reads what is typed by the browser's language: in English a comma is taken as a thousands
// separator, so 1,5 became 15 without a word, and in German the field shows 1,5. The desktop app pins its browser's
// language to English (src/main.mjs) so fields always show the dot, and this turns a typed or pasted comma into the
// dot before the field sees it, refusing a second separator in words rather than reading 1.000,5 as 1.0005. A change
// the field could not read (Chromium then gives an empty value, which many fields once read as 0) is stopped before
// any handler sees it, and said.
//
// installNumberFields(window) once per window, before the window's own listeners, since it listens in the capture phase.

import { parseNumberInput, t } from '../i18n.mjs';

const isNumberField = (target) => target?.tagName === 'INPUT' && target.type === 'number';

const said = new WeakSet();

function say(input, key) {
    said.add(input);
    input.setCustomValidity(t(key));
    input.reportValidity();
}

// What a pasted or dropped text becomes in a number field: the number with a dot, or null if it is not one.
export function numberFieldText(text) {
    const typed = String(text ?? '').trim();
    if (!typed.includes(',')) return typed;
    const value = parseNumberInput(typed);
    return Number.isFinite(value) ? typed.replace(',', '.') : null;
}

export function installNumberFields(target) {
    target.addEventListener('beforeinput', (event) => {
        const input = event.target;
        if (!isNumberField(input) || typeof event.data !== 'string' || !event.data.includes(',')) return;
        event.preventDefault();
        if (event.inputType === 'insertText') {
            // A field holding a decimal point already (its value has one) takes no comma as a second.
            if (event.data === ',' && input.value.includes('.')) return say(input, 'numberField.secondSeparator');
            input.ownerDocument.execCommand('insertText', false, event.data.replace(',', '.'));
            return;
        }
        const text = numberFieldText(event.data);
        if (text === null) return say(input, 'numberField.notANumber');
        input.ownerDocument.execCommand('insertText', false, text);
    }, true);
    target.addEventListener('input', (event) => {
        if (!said.has(event.target)) return;
        said.delete(event.target);
        event.target.setCustomValidity('');
    }, true);
    target.addEventListener('change', (event) => {
        const input = event.target;
        if (!isNumberField(input) || !input.validity.badInput) return;
        event.stopImmediatePropagation();
        say(input, 'numberField.notANumber');
    }, true);
}
