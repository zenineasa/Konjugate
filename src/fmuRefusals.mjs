/* Copyright © 2027 Zenin Easa Panthakkalakath */

// Why an FMU node cannot run, as the engine says it (engine/src/fmuResolution.cpp; docs/proposals/engineCommandLine.md, stage 5): its code
// (fmuNotInstalled, ...; FMU_NOT_INSTALLED on the command line) and the values of its sentence, among them `messageKey`, the app's catalog
// key for it, and a sentence within it as `<name>Json` ({ message, values }, the engine's message object). Said here in the person's language,
// with the code the app's resolver gave it when the app resolved FMUs itself.

import { LocalizedError, formatList, joinList, messagePart, t } from './i18n.mjs';

// Said in the person's language wherever it is shown (src/i18n.mjs LocalizedError), with a code naming the kind of problem.
export class FmiResolutionError extends LocalizedError {
    constructor(key, values = {}, code = 'FMI_RESOLUTION_FAILED') {
        super(key, values);
        this.name = 'FmiResolutionError';
        this.code = code;
    }
}

const isEngineMessage = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && typeof value.message === 'string';

// The values of an engine message as the app's messages take them: a sentence of its own as a message part, a list joined as the language
// joins one.
function partValues(values) {
    return Object.fromEntries(Object.entries(values ?? {}).map(([name, value]) => [name, partOf(value)]));
}

function partOf(value) {
    if (isEngineMessage(value)) return messagePart(value.message, partValues(value.values));
    // A list said with "or" ({ or: [...] }: "GCC or clang"), as the language says one.
    if (value && typeof value === 'object' && Array.isArray(value.or)) return formatList(value.or.map((item) => (isEngineMessage(item) ? t(item.message, partValues(item.values)) : String(item))), 'disjunction');
    if (Array.isArray(value)) return joinList(value.map((item) => (isEngineMessage(item) ? t(item.message, partValues(item.values)) : String(item))));
    return value;
}

// An engine message ({ message, values }) as a sentence in the person's language; anything else as it is.
export function sayEngineMessage(value) {
    return isEngineMessage(value) ? t(value.message, partValues(value.values)) : value;
}

// An FMU refusal the engine gave (its code and values, PREPARATION_REFUSED or a report), as the app's resolver threw it; null for a code
// that is not one. A refusal of resolution names its sentence (messageKey); an FMU's own refusal during a run (fmuRefused,
// src/runFailure.mjs) does not, and is not one.
export function fmuRefusalError({ code, values = {} }) {
    if (typeof code !== 'string' || !/^fmu[A-Z]/.test(code) || typeof values?.messageKey !== 'string') return null;
    const upper = code.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
    const { messageKey, ...rest } = values;
    const sentence = {};
    for (const [name, value] of Object.entries(rest)) {
        if (name.endsWith('Json') && typeof value === 'string') {
            try {
                sentence[name.slice(0, -'Json'.length)] = partOf(JSON.parse(value));
                continue;
            } catch {
                // Not an engine message after all: kept as it came.
            }
        }
        sentence[name] = value;
    }
    return new FmiResolutionError(messageKey, sentence, upper);
}
