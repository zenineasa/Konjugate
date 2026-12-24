/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The one element every connection's protection is shown with (docs/proposals/connectionSecurity.md): an icon and the sentence that
// says what is exposed and what to do, coloured red or yellow only where the person can act, a plain note where the protocol has no
// encryption, and nothing at all where there is nothing to say. Never colour alone. `role="status"`, so a change is read out.

import { listSeparator } from './i18n.mjs';

const icons = { red: '⛔', yellow: '⚠', note: 'ⓘ' };

// Shows `answer` (src/connectionSecurity.mjs's { level, key, values }) in `element`, an empty block the page keeps for it, with
// `translate(key, values)` for the sentence. Hidden when the answer has no level.
export function showConnectionMark(element, answer, translate) {
    if (!element) return;
    const level = answer?.level ?? null;
    element.hidden = !level;
    element.dataset.level = level ?? '';
    element.setAttribute('role', 'status');
    element.classList.add('connectionMark');
    for (const name of ['red', 'yellow', 'note']) element.classList.toggle(name, name === level);
    if (!level) {
        element.replaceChildren();
        return;
    }
    const values = { ...(answer.values ?? {}) };
    if (Array.isArray(values.addresses)) values.addresses = values.addresses.join(listSeparator());
    const icon = element.ownerDocument.createElement('span');
    icon.className = 'connectionMarkIcon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = icons[level];
    const text = element.ownerDocument.createElement('span');
    text.className = 'connectionMarkText';
    text.textContent = translate(answer.key, values);
    element.replaceChildren(icon, text);
}
