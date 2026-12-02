/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What else the twin follows (docs/proposals/twinFollowedStates.md, step 4): of the states no sensor measures, those shown as it runs. Up to
// followThreshold of them are followed until a choice is made, and none past it. Chosen in the setup's fourth step and, while the twin runs,
// from the room's **What the twin infers**; kept with the setup as `live.follow`. The twin computes every state either way.

import { followedStateIds, followThreshold, statesWithoutSensorIn } from '../twinSetup.mjs';
import { $ } from './common.mjs';
import { formatList, formatNumber, localizedMessage, t } from '../i18n.mjs';

// The most rows a list draws at once; the rest are found by searching.
const mostRows = 200;

// The states that may be followed: { id, label, unit, group }, in the model's order; `group` the subsystems a state's node is in, by
// `groupOf(candidate)`, which the list is headed by. `outline`: the model's (src/twinOutline.mjs).
export function followCandidates(outline, candidates, rows, groupOf = () => '') {
    const mapped = rows.filter((row) => row.target);
    const ids = statesWithoutSensorIn(outline, {
        outputs: mapped.filter((row) => row.role === 'output' && row.target.kind === 'state').map((row) => row.target.id),
        inputs: mapped.filter((row) => row.role === 'input' && row.target.kind === 'parameter').map((row) => row.target.id)
    });
    const byId = new Map(candidates.filter((candidate) => candidate.kind === 'state').map((candidate) => [candidate.id, candidate]));
    return ids.map((id) => ({ id, label: byId.get(id)?.label ?? t('twin.follow.stateN', { id }), unit: byId.get(id)?.unit ?? '', group: byId.get(id) ? groupOf(byId.get(id)) : '' }));
}

// In words: what is followed of those that may be.
export function followSummary(candidates, follow) {
    const count = candidates.length;
    if (!count) return t('twin.follow.nothing');
    const followedIds = followedStateIds(candidates.map((candidate) => candidate.id), follow);
    const followed = followedIds.length;
    // Up to three states without a sensor are named, which says more than a count.
    if (count <= 3) {
        const names = formatList(candidates.filter((candidate) => followedIds.includes(candidate.id)).map((candidate) => candidate.label));
        if (!followed) return t('twin.follow.fewNotFollowed', { count });
        return followed < count ? t('twin.follow.fewFollowedOf', { followed, names, count }) : t('twin.follow.fewFollowed', { followed, names });
    }
    if (!Array.isArray(follow)) return count <= followThreshold ? t('twin.follow.allFollowed', { count }) : t('twin.follow.noneYet', { count });
    if (followed === count) return t('twin.follow.allFollowed', { count });
    return followed ? t('twin.follow.someFollowed', { followed, count: formatNumber(count) }) : t('twin.follow.noneFollowed', { count });
}

// A list to choose from, searched by name: each state a row with a box. `chosen` a Set of ids, changed in place; `onChange` told after.
// `scope`: { ids } narrows what is listed to those states (a Set), until `ids` is null; the count is still of them all.
export function followPicker({ search, rows, count, all, none, canvas = null }, { candidates, chosen, onChange = () => {}, pickOnCanvas = null, scope = { ids: null } }) {
    const render = () => {
        const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        const matching = candidates.filter((candidate) => (!scope.ids || scope.ids.has(candidate.id)) && words.every((word) => `${candidate.label} ${candidate.group ?? ''} ${candidate.unit}`.toLowerCase().includes(word)));
        let group = null;
        const items = matching.slice(0, mostRows).flatMap((candidate) => {
            const heading = candidate.group && candidate.group !== group ? [Object.assign(document.createElement('h5'), { className: 'followGroup', textContent: candidate.group })] : [];
            group = candidate.group ?? group;
            const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: chosen.has(candidate.id) });
            box.dataset.stateId = String(candidate.id);
            box.dataset.glow = `state:${candidate.id}`;
            box.addEventListener('change', () => {
                if (box.checked) chosen.add(candidate.id);
                else chosen.delete(candidate.id);
                say();
                onChange();
            });
            const label = document.createElement('label');
            label.className = 'followRow';
            label.dataset.glow = `state:${candidate.id}`;
            label.append(box, Object.assign(document.createElement('span'), { textContent: candidate.label }));
            if (candidate.unit) label.append(Object.assign(document.createElement('small'), { textContent: candidate.unit }));
            return [...heading, label];
        });
        if (matching.length > mostRows) items.push(Object.assign(document.createElement('p'), { className: 'status', textContent: t('twin.follow.more', { count: formatNumber(matching.length - mostRows) }) }));
        if (!matching.length) items.push(Object.assign(document.createElement('p'), { className: 'status', textContent: t('twin.follow.noMatch') }));
        rows.replaceChildren(...items);
        say();
        return matching;
    };
    const say = () => { count.textContent = t('twin.follow.count', { chosen: formatNumber(chosen.size), total: formatNumber(candidates.length) }); };
    search.oninput = render;
    all.onclick = () => {
        for (const candidate of render()) chosen.add(candidate.id);
        render();
        onChange();
    };
    none.onclick = () => {
        chosen.clear();
        render();
        onChange();
    };
    // Pick on the canvas: chosen in the project window, by clicking the nodes; what comes back takes the place of what was ticked.
    if (canvas) {
        canvas.hidden = !pickOnCanvas;
        canvas.onclick = async () => {
            const picked = await pickOnCanvas(candidates.map((candidate) => candidate.id), [...chosen]).catch(() => null);
            if (!picked) return;
            chosen.clear();
            for (const id of picked) chosen.add(id);
            render();
            onChange();
        };
    }
    render();
    return { render };
}

// The room's: what is followed, changed while the twin runs. `apply(ids)` is given the choice; resolves once it is in. `near`: { name,
// ids }, opened from a strip's Follow more here: the list narrowed to its node's states, which Show every state widens.
export function openFollowDialog({ candidates, follow, apply, pickOnCanvas = null, near = null }) {
    const dialog = $('#followDialog');
    const chosen = new Set(followedStateIds(candidates.map((candidate) => candidate.id), follow));
    $('#followDialogSearch').value = '';
    $('#followDialogStatus').textContent = '';
    const scope = { ids: near ? new Set(near.ids) : null };
    $('#followDialogTitle').textContent = near ? t('twin.follow.moreOf', { name: near.name }) : t('twin.follow.whatElse');
    $('#followDialogNear').hidden = !near;
    if (near) $('#followDialogNear span').textContent = t('twin.follow.nearStates', { name: near.name });
    const picker = followPicker({ search: $('#followDialogSearch'), rows: $('#followDialogRows'), count: $('#followDialogCount'), all: $('#followDialogAll'), none: $('#followDialogNone'), canvas: $('#followDialogCanvas') }, { candidates, chosen, pickOnCanvas, scope });
    $('#followDialogEvery').onclick = () => {
        scope.ids = null;
        $('#followDialogNear').hidden = true;
        $('#followDialogTitle').textContent = t('twin.follow.whatElse');
        picker.render();
        $('#followDialogSearch').focus();
    };
    $('#followDialogApply').onclick = async () => {
        $('#followDialogApply').disabled = true;
        $('#followDialogStatus').textContent = t('twin.follow.restarting');
        try {
            await apply(candidates.map((candidate) => candidate.id).filter((id) => chosen.has(id)));
            dialog.close();
        } catch (error) {
            $('#followDialogStatus').textContent = t('twin.follow.notChanged', { error: localizedMessage(error) });
        } finally {
            $('#followDialogApply').disabled = false;
        }
    };
    dialog.showModal();
}
