/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Arranging a control room's tabs (docs/proposals/twinFollowedStates.md, "Step 5: tabs"): one panel, opened from the setup's fifth step
// and from the room, with each tab's name and the signals in it. A signal may be in several tabs, or in none (it is still judged, and in
// the Overview).

import { $ } from './common.mjs';
import { t } from '../i18n.mjs';
import { enhanceSelect } from './picker.mjs';

const element = (tag, properties = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children.filter((child) => child !== null && child !== undefined));
    return made;
};

// `signals`: [{ name, label, kind: 'measured' | 'input', group }], `group` where it is in the model (its subsystems and node), which the
// picker is grouped by; `tabs`: the tabs as they are, or null. Resolves with the tabs arranged ([{ name, items }], or null for one
// column), or undefined when cancelled. Each tab lists what is in it, each with Remove, and adds from the picker (picker.mjs), so a room
// of hundreds of signals is not a box for each in each tab.
export function arrangeTabs({ signals, tabs }) {
    const dialog = $('#arrangeDialog');
    let arranged = structuredClone(tabs ?? [{ name: t('twin.tabs.signals'), items: signals.map((signal) => signal.name) }]);
    const render = () => {
        $('#arrangeTabsList').replaceChildren(...arranged.map((tab, index) => {
            const name = element('input', { type: 'text', value: tab.name, maxLength: 60, className: 'arrangeName' });
            name.setAttribute('aria-label', t('twin.tabs.nameLabel', { number: index + 1 }));
            name.addEventListener('input', () => { tab.name = name.value; });
            const remove = element('button', { type: 'button', textContent: t('twin.tabs.remove'), className: 'small', disabled: arranged.length === 1 });
            remove.addEventListener('click', () => {
                arranged.splice(index, 1);
                render();
            });
            const byName = new Map(signals.map((signal) => [signal.name, signal]));
            const held = tab.items.filter((item) => byName.has(item)).map((item) => {
                const signal = byName.get(item);
                const off = element('button', { type: 'button', className: 'small arrangeRemove', textContent: '×', title: t('twin.tabs.takeOff', { name: signal.label }) });
                off.setAttribute('aria-label', tab.name ? t('twin.tabs.takeOffNamed', { name: signal.label, tab: tab.name }) : t('twin.tabs.takeOff', { name: signal.label }));
                off.addEventListener('click', () => {
                    tab.items = tab.items.filter((other) => other !== item);
                    render();
                });
                const row = element('div', { className: `arrangeItem${signal.kind === 'input' ? ' arrangeInput' : ''}` }, element('span', { textContent: signal.label }), signal.kind === 'input' ? element('small', { textContent: t('twin.tabs.input') }) : null, off);
                row.dataset.signal = signal.name;
                return row;
            });
            // Added from the picker: what is not in this tab yet, grouped where it is in the model.
            const add = element('select', { className: 'arrangeAddSignal' });
            add.setAttribute('aria-label', tab.name ? t('twin.tabs.addToNamed', { tab: tab.name }) : t('twin.tabs.addTo'));
            const missing = signals.filter((signal) => !tab.items.includes(signal.name));
            add.append(new Option('', ''), ...missing.map((signal) => new Option(signal.label, signal.name)));
            add.value = '';
            add.disabled = !missing.length;
            add.addEventListener('change', () => {
                if (!add.value) return;
                tab.items = [...tab.items, add.value];
                render();
                // Ready for the next one.
                $(`[data-tab="${index}"] .pickerButton`, $('#arrangeTabsList'))?.focus();
            });
            const list = element('div', { className: 'arrangeItems' }, ...(held.length ? held : [element('p', { className: 'hint', textContent: t('twin.tabs.empty') })]));
            const card = element('section', { className: 'arrangeTab' }, element('header', {}, name, remove), list, add);
            card.dataset.tab = String(index);
            enhanceSelect(add, {
                placeholder: missing.length ? t('twin.tabs.addSignal') : t('twin.tabs.allIn'),
                searchLabel: t('twin.tabs.findSignal'),
                describe: (option) => {
                    const signal = byName.get(option.value);
                    return { group: signal?.kind === 'input' ? t('twin.tabs.inputs') : signal?.group ?? '', words: `${signal?.name ?? ''} ${signal?.group ?? ''}` };
                }
            });
            return card;
        }));
        say();
    };
    const say = () => {
        const placed = new Set(arranged.flatMap((tab) => tab.items));
        const loose = signals.filter((signal) => signal.kind === 'measured' && !placed.has(signal.name)).length;
        $('#arrangeStatus').textContent = loose ? t('twin.tabs.loose', { count: loose }) : '';
    };
    $('#arrangeAdd').onclick = () => {
        let number = arranged.length + 1;
        while (arranged.some((tab) => tab.name === t('twin.tabs.tabN', { number }))) number += 1;
        arranged.push({ name: t('twin.tabs.tabN', { number }), items: [] });
        render();
    };
    render();
    dialog.showModal();
    // Answered from the button pressed, at once: a dialog's close event can wait while its window is behind another.
    return new Promise((resolve) => {
        let answered = false;
        const answer = (value) => {
            if (answered) return;
            answered = true;
            resolve(value);
        };
        $('#arrangeOneColumn').onclick = () => {
            answer(null);
            dialog.close('one');
        };
        dialog.querySelector('form').onsubmit = (event) => {
            if (event.submitter?.value !== 'done') answer(undefined);
            else {
                const named = arranged.map((tab) => ({ name: tab.name.trim() || t('twin.tabs.untitled'), items: tab.items }));
                answer(named.length ? named : null);
            }
        };
        // Escape.
        dialog.addEventListener('close', () => answer(undefined), { once: true });
    });
}
