/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Arranging a control room's tabs (docs/proposals/twinFollowedStates.md, "Step 5: tabs"): one panel, opened from the setup's fifth step
// and from the room, with each tab's name and the signals in it. A signal may be in several tabs, or in none (it is still judged, and in
// the Overview).

import { $ } from './common.mjs';

const element = (tag, properties = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children.filter((child) => child !== null && child !== undefined));
    return made;
};

// `signals`: [{ name, label, kind: 'measured' | 'input' }]; `tabs`: the tabs as they are, or null. Resolves with the tabs arranged
// ([{ name, items }], or null for one column), or undefined when cancelled.
export function arrangeTabs({ signals, tabs }) {
    const dialog = $('#arrangeDialog');
    let arranged = structuredClone(tabs ?? [{ name: 'Signals', items: signals.map((signal) => signal.name) }]);
    const render = () => {
        $('#arrangeTabsList').replaceChildren(...arranged.map((tab, index) => {
            const name = element('input', { type: 'text', value: tab.name, maxLength: 60, className: 'arrangeName' });
            name.setAttribute('aria-label', `Name of tab ${index + 1}`);
            name.addEventListener('input', () => { tab.name = name.value; });
            const remove = element('button', { type: 'button', textContent: 'Remove the tab', className: 'small', disabled: arranged.length === 1 });
            remove.addEventListener('click', () => {
                arranged.splice(index, 1);
                render();
            });
            const boxes = signals.map((signal) => {
                const box = element('input', { type: 'checkbox', checked: tab.items.includes(signal.name) });
                box.dataset.signal = signal.name;
                box.addEventListener('change', () => {
                    tab.items = box.checked ? [...tab.items, signal.name] : tab.items.filter((item) => item !== signal.name);
                    say();
                });
                return element('label', { className: `followRow${signal.kind === 'input' ? ' arrangeInput' : ''}` }, box, element('span', { textContent: signal.label }), signal.kind === 'input' ? element('small', { textContent: 'input' }) : null);
            });
            const card = element('section', { className: 'arrangeTab' }, element('header', {}, name, remove), element('div', { className: 'followRows' }, ...boxes));
            card.dataset.tab = String(index);
            return card;
        }));
        say();
    };
    const say = () => {
        const placed = new Set(arranged.flatMap((tab) => tab.items));
        const loose = signals.filter((signal) => signal.kind === 'measured' && !placed.has(signal.name)).length;
        $('#arrangeStatus').textContent = loose ? `${loose} measured signal${loose === 1 ? ' is' : 's are'} in no tab: still judged, and in the Overview.` : '';
    };
    $('#arrangeAdd').onclick = () => {
        let number = arranged.length + 1;
        while (arranged.some((tab) => tab.name === `Tab ${number}`)) number += 1;
        arranged.push({ name: `Tab ${number}`, items: [] });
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
                const named = arranged.map((tab) => ({ name: tab.name.trim() || 'Untitled', items: tab.items }));
                answer(named.length ? named : null);
            }
        };
        // Escape.
        dialog.addEventListener('close', () => answer(undefined), { once: true });
    });
}
