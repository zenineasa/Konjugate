/* Copyright © 2026 Zenin Easa Panthakkalakath */

// One searchable picker for wherever the twin asks for a state or a parameter (docs/proposals/twinFollowedStates.md, "The picker"). It
// takes over a <select>, which stays, hidden, as the value the rest of the window reads and sets (and a change still reaches it as a
// 'change' event): the button shows what is chosen, and opens a list grouped by subsystem and node, searched by the words of the node's
// name, the state's name, its symbol and its unit, with suggestions first and their reasons, a unit that cannot match marked, only the
// rows in view built, and the keyboard used throughout.

import { formatNumber, t } from '../i18n.mjs';

const rowHeight = 30;
const listHeight = 330;

const element = (tag, properties = {}, ...children) => {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
    return made;
};

let open = null;

function closePicker({ refocus = true } = {}) {
    if (!open) return;
    const { popover, button, cleanup } = open;
    open = null;
    cleanup();
    popover.remove();
    button.setAttribute('aria-expanded', 'false');
    if (refocus) button.focus();
}

// `describe(option)`: what the picker says of each option of the select, { group, words, reason, warning, suggested } (all optional);
// options with no value (a "Choose…") are left out of the list. Returns { refresh }, to call when the select's value or options change
// without a 'change' event.
export function enhanceSelect(select, { describe = () => ({}), placeholder = t('twin.setup.followChange'), searchLabel = t('twin.picker.find') } = {}) {
    if (select.dataset.picker) return select.pickerControl;
    select.dataset.picker = 'true';
    select.classList.add('pickerBacked');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    const button = element('button', { type: 'button', className: 'pickerButton' });
    button.setAttribute('aria-haspopup', 'listbox');
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-label', select.getAttribute('aria-label') ?? placeholder); // i18n-ignore: copies a label already in the language
    select.after(button);
    const refresh = () => {
        const chosen = select.selectedOptions[0];
        button.textContent = chosen?.value ? chosen.textContent : placeholder;
        button.classList.toggle('empty', !chosen?.value);
        button.disabled = select.disabled;
        button.title = chosen?.value ? chosen.textContent : '';
    };
    select.addEventListener('change', refresh);
    // Shown, hidden and turned off with its select.
    new MutationObserver(() => {
        button.hidden = select.hidden;
        refresh();
    }).observe(select, { attributes: true, attributeFilter: ['hidden', 'disabled'] });
    button.hidden = select.hidden;
    refresh();

    const items = () => [...select.options].filter((option) => option.value).map((option) => {
        const said = describe(option) ?? {};
        const group = said.group ?? option.parentElement?.label ?? '';
        return {
            value: option.value, label: option.textContent, disabled: option.disabled, group, reason: said.reason ?? option.dataset.why ?? '', warning: said.warning ?? '', suggested: Boolean(said.suggested),
            words: `${option.textContent} ${group} ${said.words ?? ''}`.toLowerCase()
        };
    });

    button.addEventListener('click', () => {
        if (open?.button === button) {
            closePicker();
            return;
        }
        closePicker({ refocus: false });
        const all = items();
        const search = element('input', { type: 'search', placeholder: searchLabel, className: 'pickerSearch' });
        search.setAttribute('aria-label', searchLabel);
        search.setAttribute('aria-controls', 'pickerList');
        const spacer = element('div', { className: 'pickerSpacer' });
        const list = element('div', { className: 'pickerList', id: 'pickerList', role: 'listbox' }, spacer);
        const said = element('p', { className: 'pickerSaid' });
        const popover = element('div', { className: 'pickerPopover' }, search, list, said);
        document.body.append(popover);
        let rows = [];
        let active = -1;
        // The rows: the suggestions first, then each group under its heading; an item is shown when every word searched is in its words.
        const build = () => {
            const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            const matching = all.filter((item) => words.every((word) => item.words.includes(word)));
            const suggested = matching.filter((item) => item.suggested);
            rows = suggested.length ? [{ heading: t('twin.picker.suggested') }, ...suggested.map((item) => ({ item }))] : [];
            let group = null;
            for (const item of matching.filter((candidate) => !candidate.suggested)) {
                if (item.group !== group) {
                    group = item.group;
                    if (group) rows.push({ heading: group });
                }
                rows.push({ item });
            }
            said.textContent = matching.length === all.length ? t('twin.picker.toChoose', { count: formatNumber(all.length) }) : t('twin.picker.someOf', { shown: formatNumber(matching.length), total: formatNumber(all.length) });
            if (!matching.length) said.textContent = t('twin.picker.nothing');
            active = rows.findIndex((row) => row.item && !row.item.disabled && row.item.value === select.value);
            if (active < 0) active = rows.findIndex((row) => row.item && !row.item.disabled);
            spacer.style.height = `${rows.length * rowHeight}px`;
            draw();
        };
        // Only the rows in view are built.
        const draw = () => {
            const first = Math.max(0, Math.floor(list.scrollTop / rowHeight) - 4);
            const last = Math.min(rows.length, first + Math.ceil(listHeight / rowHeight) + 8);
            const made = [];
            for (let index = first; index < last; index += 1) {
                const row = rows[index];
                const top = `${index * rowHeight}px`;
                if (row.heading) {
                    made.push(element('div', { className: 'pickerHeading', textContent: row.heading, style: `top: ${top}` }));
                    continue;
                }
                const { item } = row;
                const option = element('div', { className: `pickerItem${index === active ? ' active' : ''}${item.disabled ? ' disabled' : ''}${item.value === select.value ? ' chosen' : ''}`, style: `top: ${top}` },
                    element('span', { className: 'pickerLabel', textContent: item.label }),
                    item.warning ? element('small', { className: 'pickerWarning', textContent: item.warning }) : null,
                    item.reason ? element('small', { className: 'pickerReason', textContent: item.reason }) : null);
                option.setAttribute('role', 'option');
                option.setAttribute('aria-selected', String(item.value === select.value));
                option.id = `pickerOption${index}`;
                option.dataset.value = item.value;
                if (/^(state|parameter):\d+$/.test(item.value)) option.dataset.glow = item.value;
                option.addEventListener('pointerdown', (event) => event.preventDefault());
                option.addEventListener('click', () => choose(item));
                made.push(option);
            }
            spacer.replaceChildren(...made);
            if (active >= 0) search.setAttribute('aria-activedescendant', `pickerOption${active}`);
            // The row reached with the keyboard is said, for what it is to glow where it is drawn.
            const reached = rows[active]?.item?.value;
            if (reached && /^(state|parameter):\d+$/.test(reached)) search.dispatchEvent(new CustomEvent('pickeractive', { bubbles: true, detail: reached }));
        };
        const choose = (item) => {
            if (!item || item.disabled) return;
            select.value = item.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
            closePicker();
        };
        const moveTo = (index) => {
            const step = index > active ? 1 : -1;
            let next = index;
            while (rows[next] && (!rows[next].item || rows[next].item.disabled)) next += step;
            if (!rows[next]) return;
            active = next;
            if (active * rowHeight < list.scrollTop) list.scrollTop = active * rowHeight;
            else if ((active + 1) * rowHeight > list.scrollTop + listHeight) list.scrollTop = (active + 1) * rowHeight - listHeight;
            draw();
        };
        search.addEventListener('input', () => { list.scrollTop = 0; build(); });
        search.addEventListener('keydown', (event) => {
            const keys = { ArrowDown: () => moveTo(active + 1), ArrowUp: () => moveTo(active - 1), PageDown: () => moveTo(Math.min(rows.length - 1, active + 10)), PageUp: () => moveTo(Math.max(0, active - 10)),
                Enter: () => choose(rows[active]?.item), Escape: () => closePicker() };
            if (keys[event.key]) {
                event.preventDefault();
                keys[event.key]();
            } else if (event.key === 'Tab') closePicker({ refocus: false });
        });
        list.addEventListener('scroll', draw, { passive: true });
        // Under its button, or above it where there is no room below; inside the window.
        const box = button.getBoundingClientRect();
        const width = Math.max(box.width, 340);
        const below = window.innerHeight - box.bottom > listHeight + 90;
        Object.assign(popover.style, {
            left: `${Math.max(8, Math.min(box.left, window.innerWidth - width - 8))}px`, width: `${width}px`,
            ...(below ? { top: `${box.bottom + 4}px` } : { bottom: `${window.innerHeight - box.top + 4}px` })
        });
        const outside = (event) => { if (!popover.contains(event.target) && event.target !== button) closePicker({ refocus: false }); };
        document.addEventListener('pointerdown', outside, true);
        window.addEventListener('resize', () => closePicker({ refocus: false }), { once: true });
        open = { popover, button, cleanup: () => document.removeEventListener('pointerdown', outside, true) };
        button.setAttribute('aria-expanded', 'true');
        build();
        if (active > 0) list.scrollTop = Math.max(0, active * rowHeight - listHeight / 2);
        draw();
        search.focus();
    });
    select.pickerControl = { refresh, button };
    return select.pickerControl;
}
