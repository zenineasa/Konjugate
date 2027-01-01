/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The engineer's view of the control room (docs/proposals/controlRoom.md, "The engineer's view, and changing the model"): what
// changes the twin. A tunable parameter set here, or a refit accepted, is applied to the twin from its latest move and kept in the
// model (an undoable edit in the project window), so there is one model; the warning is taken at once; what a move does with each
// measured signal, the parameters the estimator tracks, and the twin's timing take effect when it starts again.

import { enhanceSelect } from './picker.mjs';
import { $, $$, cleanError, dataClock, element, formatSpan, labelInSentence, rateUnit, shown, spanText } from './common.mjs';
import { withOutlineValues } from '../twinOutline.mjs';
import { addEvent, currentTwin, notYet, onTabShown, whyNotYet } from './room.mjs';
import { followableStatesIn, forecastChoices, forecastLabels, parsePlan, planText, scoreSentence } from '../inputForecast.mjs';
import { timingProblem } from '../twinSetup.mjs';
import { t } from '../i18n.mjs';

let host = null;
let on = false;
let refit = null;       // what the last refit found: { plan, report }
let dirty = false;

export const engineerOn = () => on;

// host: { api, states() → the model's states, restartWith(live), saveLive(partial), askProject(action, payload) }
export function initEngineer(given) {
    for (const button of $$('.engineerAll')) button.addEventListener('click', () => {
        showAll = !showAll;
        engineerTabChanged();
    });
    host = given;
    $('#refitRun').addEventListener('click', () => runRefit());
    $('#refitApply').addEventListener('click', () => applyRefit(false));
    $('#refitKeep').addEventListener('click', () => applyRefit(true));
    $('#alertAmount').addEventListener('change', () => setAlert());
    $('#lateMode').addEventListener('change', () => { $('#lateAmountField').hidden = $('#lateMode').value !== 'within'; });
    for (const field of ['#members', '#inputUncertainty', '#timingWindow', '#timingStride', '#timingHorizon', '#timingTrend', '#timingStep', '#lateMode', '#lateAmount']) $(field).addEventListener('change', () => markDirty());
    // The unit the window, the time between moves and the forecast are typed in: what they read is kept, only said in another unit.
    $('#timingUnit').addEventListener('change', () => {
        const from = Number($('#timingUnit').dataset.factor) || 60;
        const to = Number($('#timingUnit').value);
        for (const field of [...timingFields.map((selector) => $(selector)), ...$$('.forecastSpan')]) {
            const value = Number(field.value);
            if (field.value !== '' && Number.isFinite(value)) field.value = String(Number((value * from / to).toPrecision(12))); // number-display: a field's value
        }
        showTimingUnit(to);
    });
    $('#restartTwin').addEventListener('click', () => restart());
}

// The rows for each signal and input are the open tab's (docs/proposals/twinFollowedStates.md, "The room with tabs"), with All; on the
// Overview, and in a room with no tabs, they are all. Rows of other tabs are hidden, not left out, so their settings still count.
let showAll = false;
export function engineerTabChanged() {
    const twin = currentTwin();
    const narrowed = Boolean(twin?.layout?.tabs) && Boolean(twin.tab) && twin.tab !== 'overview';
    for (const button of $$('.engineerAll')) {
        button.hidden = !narrowed;
        button.setAttribute('aria-pressed', String(showAll));
        button.textContent = showAll ? t('twin.engineer.thisTab') : t('twin.room.all');
        button.title = showAll ? t('twin.engineer.thisTabTitle') : t('twin.engineer.allTitle');
    }
    const narrow = (rows, field) => {
        for (const row of rows) row.hidden = narrowed && !showAll && !onTabShown(row.querySelector(`[${field}]`)?.getAttribute(field));
    };
    narrow($$('#correctionRows .correctionRow'), 'data-signal');
    narrow($$('#inputForecastRows .forecastRow'), 'data-input');
}

export function showEngineer(visible) {
    on = visible;
    $('#engineer').hidden = !visible;
    const twin = currentTwin();
    if (visible && twin) engineerOpened(twin);
}

// The view filled in from the twin as it runs: its settings, its model's tunable parameters, its measured signals.
export function engineerOpened(twin) {
    if (!on || !twin) return;
    const live = twin.run.live;
    refit = null;
    dirty = false;
    $('#refitRows').replaceChildren();
    $('#refitStatus').textContent = '';
    $('#refitApply').hidden = true;
    $('#refitKeep').hidden = true;
    const first = twin.tiles[0];
    // A drift is a difference, the same in kelvin and in °C: said in the unit the room shows.
    const unit = first?.target?.unit === 'K' && twin.layout?.temperature !== 'K' ? '°C' : first?.target?.unit ?? '';
    showAlert(twin, unit);
    showTiming(twin);
    $('#lateMode').value = live.late?.mode ?? 'automatic';
    $('#lateAmount').value = String(live.late?.seconds > 0 ? Number((live.late.seconds / 60).toPrecision(6)) : 60); // number-display: a field's value
    $('#lateAmountField').hidden = $('#lateMode').value !== 'within';
    $('#members').value = String(live.members);
    $('#inputUncertainty').checked = live.inputUncertainty !== false;
    renderTunable(twin);
    renderCorrections(twin);
    renderInputForecasts(twin);
    refreshButtons(twin);
}

export function engineerCycle(twin, cycle) {
    if (!on) return;
    refreshButtons(twin);
    showInputScores(twin, cycle);
    // A tracked parameter's estimate, shown where its slider would be.
    for (const parameter of cycle?.estimate?.parameters ?? []) {
        const value = $(`#tunableRows [data-parameter-id="${parameter.parameterId}"] .trackedValue`);
        if (value) value.textContent = `${shown(parameter.mean)} ± ${shown(parameter.spread)}`;
    }
}

// What waits for the twin's first move (a refit, setting a tunable value) says why under it while it cannot be done, and about how long:
// counted down by the room, and gone the moment the first move comes.
export function engineerWaits() {
    if (!on) return;
    const why = notYet();
    $('#refitRun').disabled = Boolean(why) || Boolean(refit?.running);
    $('#refitRun').title = why ?? (refit?.running ? t('twin.engineer.refitRunning') : t('twin.engineer.refitTitle'));
    // (A refit that is running says so in its own status.)
    $('#refitWhy').hidden = !why;
    $('#refitWhy').textContent = why ?? '';
    const fields = $$('#tunableRows input');
    for (const field of fields) {
        field.disabled = Boolean(why);
        field.setAttribute('aria-describedby', 'tunableWhy');
    }
    $('#tunableWhy').hidden = !why || !fields.length;
    const wait = whyNotYet();
    $('#tunableWhy').textContent = !wait ? '' : wait.firstMove ? t('twin.engineer.setOnceFirstMove', { when: wait.when }) : t('twin.engineer.setWhileRunning', { reason: wait.reason });
    // Nothing to start again with until a setting here is changed (one it cannot run with says so instead).
    if (!dirty) {
        $('#restartNote').className = 'status';
        $('#restartNote').textContent = t('twin.engineer.restartNote');
    }
}

function refreshButtons(twin) {
    engineerWaits();
    $('#restartTwin').disabled = !dirty || Boolean(timingProblem(liveFromForm(twin)) ?? inputsFromForm(twin, Number($('#timingUnit').value) || 60).problem);
    // What a refit found: applied to the twin while it runs. Once it has stopped (a log played to its end while the fit ran) there is
    // no twin to run on with it, so Apply is not offered, and says why; the values can still be kept in the model, for its next run.
    if (refit?.report) {
        const parameters = refit.plan.tunable.some((entry) => entry.kind === 'parameter');
        $('#refitApply').hidden = !twin.running;
        $('#refitKeep').hidden = !parameters;
        $('#refitKeep').textContent = twin.running ? t('twin.room.refitKeep') : t('twin.engineer.keepInModel');
        if (!twin.running) {
            $('#refitStatus').className = 'status warning';
            $('#refitStatus').textContent = t('twin.engineer.stoppedValues', { parameters: String(parameters) });
        }
    }
}

// ---- Each input, in the forecast ----------------------------------------------------------------------------------------------------
// How each input is carried past now (src/inputForecast.mjs): the choice, and the spans it reads, in the timing's unit (the span an
// average or a trend is read over, empty for the window; how long a trend takes to level off, empty for the forecast's length; the
// period a day is repeated at, empty for a day). Taken when the twin starts again.
const spanFields = { span: ['mean', 'trend', 'trend2', 'automatic'], damping: ['trend', 'trend2'], period: ['day'] };
const spanPlaceholders = () => ({ span: t('twin.engineer.forecast.spanPlaceholder'), damping: t('twin.engineer.forecast.dampingPlaceholder'), period: t('twin.engineer.forecast.periodPlaceholder') });

// An input's values as the room reads them: temperatures in °C unless it is set to kelvin, as the model keeps them.
function inputScale(twin, unit) {
    return unit === 'K' && twin.layout?.temperature !== 'K'
        ? { unit: '°C', shown: (value) => value - 273.15, kept: (value) => value + 273.15 }
        : { unit: unit ?? '', shown: (value) => value, kept: (value) => value };
}
// The computer's own time zone, for a plan written here.
const ownTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function renderInputForecasts(twin) {
    const live = twin.run.live;
    const factor = Number($('#timingUnit').dataset.factor) || 60;
    if (!twin.inputs.length) {
        $('#inputForecastRows').replaceChildren(element('p', { className: 'hint', textContent: t('twin.engineer.forecast.noInputs') }));
        return;
    }
    $('#inputForecastRows').replaceChildren(...twin.inputs.map((input) => {
        const name = twin.run.nameOf(input.signal);
        const label = input.target?.label.replace(/^Shared · /, '') ?? name;
        const setting = live.inputs?.[name] ?? { forecast: 'hold' };
        const choice = element('select', { className: 'forecastChoice' });
        choice.dataset.input = name;
        choice.setAttribute('aria-label', t('twin.engineer.forecast.choiceLabel', { label }));
        choice.append(...forecastChoices.map((value) => new Option(forecastLabels[value], value)));
        choice.value = setting.forecast;
        const fields = Object.keys(spanFields).map((key) => {
            const field = element('input', { type: 'number', min: '0', step: 'any', className: 'forecastSpan', placeholder: spanPlaceholders()[key], value: setting[key] ? String(Number((setting[key] / factor).toPrecision(12))) : '' }); // number-display: a field's value
            field.dataset.input = name;
            field.dataset.key = key;
            field.title = t(`twin.engineer.forecast.${key}Title`);
            field.setAttribute('aria-label', t('twin.engineer.forecast.forInput', { what: field.title, label }));
            field.addEventListener('change', () => markDirty());
            return field;
        });
        // From a plan: daily or weekly, the programme as times and values (in the unit the room reads the input in), and the plant's
        // time zone (the computer's, for a new plan).
        const scale = inputScale(twin, input.target?.unit);
        const repeat = element('select', { className: 'forecastRepeat' });
        repeat.append(new Option(t('twin.engineer.forecast.daily'), 'daily'), new Option(t('twin.engineer.forecast.weekly'), 'weekly'));
        repeat.value = setting.plan?.repeat ?? 'daily';
        // As tall as its lines and one more, five at least, so the line being typed is in sight.
        const planRows = (text) => Math.max(5, String(text).split('\n').length + 1);
        const programme = element('textarea', {
            className: 'forecastPlan', rows: planRows(setting.plan ? planText(setting.plan, scale.shown) : ''), placeholder: `06:30 ${scale.unit === '°C' ? '21' : '1'}\n23:00 ${scale.unit === '°C' ? '17' : '0'}`,
            value: setting.plan ? planText(setting.plan, scale.shown) : ''
        });
        programme.addEventListener('input', () => { programme.rows = planRows(programme.value); });
        programme.title = scale.unit ? t('twin.engineer.forecast.planTitleUnit', { unit: scale.unit }) : t('twin.engineer.forecast.planTitle');
        const zone = element('input', { type: 'text', className: 'forecastZone', value: setting.plan?.timeZone ?? ownTimeZone(), title: t('twin.engineer.forecast.zoneTitle') });
        zone.id = `forecastZone-${name.replace(/[^A-Za-z0-9_-]+/g, '-')}`;
        const zoneLabel = element('label', { className: 'forecastZoneLabel', textContent: t('twin.engineer.forecast.zone'), htmlFor: zone.id });
        // From the model: the state it follows past now (a controller's output). Those in the input's unit, then those whose unit could
        // not be checked (a controller's output with no unit stated, or any state when the input itself has none), each said so; never
        // one a signal measures, one an input sets, one in another unit, nor one with no unit that is no controller's output
        // (src/inputForecast.mjs, followableStates). With none, the choice says so and cannot be made; one kept from before that it
        // may not follow is shown, and said.
        const states = followableStatesIn(twin.outline, { parameterId: input.target?.id, measured: twin.tiles.map((tile) => tile.target?.id), inputParameters: twin.inputs.map((other) => other.target?.id) });
        const fitting = states.filter((candidate) => !candidate.why);
        const follow = element('select', { className: 'forecastState' });
        const options = (list) => list.map((candidate) => new Option(candidate.label, String(candidate.id)));
        const group = (heading, list) => {
            if (!list.length) return [];
            const optgroup = document.createElement('optgroup');
            optgroup.label = heading;
            optgroup.append(...options(list));
            return [optgroup];
        };
        const unit = input.target?.unit;
        follow.append(...(unit
            ? [...group(t('twin.engineer.forecast.inUnit', { unit }), fitting.filter((candidate) => candidate.stated)), ...group(t('twin.engineer.forecast.unstated', { unit }), fitting.filter((candidate) => !candidate.stated))]
            : group(t('twin.engineer.forecast.unchecked', { label }), fitting)));
        // Said under the list while a state whose unit could not be checked is chosen, so the person checks it themselves.
        const followNote = element('small', { className: 'forecastFollowNote' });
        followNote.dataset.input = name;
        const showFollowNote = () => {
            const chosen = states.find((candidate) => candidate.id === Number(follow.value));
            const unchecked = choice.value === 'model' && chosen && !chosen.why && !chosen.stated;
            followNote.hidden = !unchecked;
            followNote.textContent = !unchecked ? ''
                : unit ? t('twin.engineer.forecast.noteUnstated', { state: chosen.label, label, unit })
                : t('twin.engineer.forecast.noteNoUnit', { state: chosen.unit ? `${chosen.label} (${chosen.unit})` : chosen.label, label });
        };
        const kept = setting.state ? states.find((candidate) => candidate.id === setting.state) : null;
        if (kept?.why) {
            const refused = new Option(`${kept.label} (${kept.why})`, String(kept.id));
            refused.disabled = true;
            refused.dataset.why = kept.why;
            refused.dataset.label = kept.label;
            follow.prepend(refused);
        }
        if (kept) follow.value = String(kept.id);
        // Kept with the setup while another choice is in use, once chosen, so going back to it finds it as it was.
        follow.dataset.chosen = setting.state ? '1' : '';
        follow.title = t('twin.engineer.forecast.followTitle');
        if (!fitting.length) {
            const model = [...choice.options].find((option) => option.value === 'model');
            model.disabled = true;
            model.textContent = t('twin.engineer.forecast.modelNone', { choice: forecastLabels.model });
            model.title = unit ? t('twin.engineer.forecast.modelNoneTitle', { unit, label }) : t('twin.engineer.forecast.modelNoneTitleNoUnit', { label });
        }
        follow.addEventListener('change', () => {
            follow.dataset.chosen = '1';
            showFollowNote();
        });
        for (const [element_, label_] of [[repeat, t('twin.engineer.forecast.repeatLabel')], [programme, t('twin.engineer.forecast.planLabel')], [zone, t('twin.engineer.forecast.zoneLabel')], [follow, t('twin.engineer.forecast.stateLabel')]]) {
            element_.dataset.input = name;
            element_.setAttribute('aria-label', t('twin.engineer.forecast.forInput', { what: label_, label }));
            element_.addEventListener('change', () => markDirty());
        }
        const showFields = () => {
            fields.forEach((field) => { field.hidden = !spanFields[field.dataset.key].includes(choice.value); });
            for (const field of [repeat, programme, zoneLabel, zone]) field.hidden = choice.value !== 'plan';
            follow.hidden = choice.value !== 'model';
            showFollowNote();
        };
        showFields();
        choice.addEventListener('change', () => {
            if (choice.value === 'model') follow.dataset.chosen = '1';
            showFields();
            markDirty();
        });
        const score = element('small', { className: 'forecastScore' });
        score.dataset.input = input.signal;
        const made = element('div', { className: 'forecastRow' }, element('span', { textContent: label }), choice, ...fields, repeat, zoneLabel, zone, programme, follow, followNote, score);
        // The state it follows, from the picker (picker.mjs): grouped as the list is, searched, one it may not follow shown with why.
        enhanceSelect(follow, { placeholder: t('twin.engineer.forecast.chooseState'), searchLabel: t('twin.setup.followSearch') });
        return made;
    }));
    showInputScores(twin, twin.cycles.at(-1));
    engineerTabChanged();
}

// The score beside each input: how its forecasts would have done, by the choice that came closest, against holding it; and what the
// forecast assumes of it now, and why, when that is not Hold.
function showInputScores(twin, cycle) {
    for (const score of $$('#inputForecastRows .forecastScore')) {
        const input = twin.inputs.find((candidate) => candidate.signal === score.dataset.input);
        const unit = input?.target?.unit ? ` ${input.target.unit}` : '';
        const scored = cycle?.inputScores?.[score.dataset.input];
        const projection = cycle?.projections?.[score.dataset.input];
        const parts = [];
        if (projection && projection.choice !== 'hold') parts.push(projection.reason ? t('twin.engineer.forecast.nowBecause', { assumed: labelInSentence(forecastLabels[projection.using]), reason: projection.reason }) : t('twin.engineer.forecast.now', { assumed: labelInSentence(forecastLabels[projection.using]) }));
        if (scored?.projections) parts.push(scoreSentence(scored, (value) => `${shown(Number(value.toPrecision(3)))}${unit}`)); // number-display: an error measure, to three figures
        else parts.push(t('twin.engineer.forecast.notScored'));
        score.textContent = parts.join(' ');
    }
}

// What each input's choice in the form says, for the live settings; `problem` the first thing that cannot be used as written.
function inputsFromForm(twin, factor) {
    const inputs = {};
    let problem = null;
    for (const choice of $$('#inputForecastRows .forecastChoice')) {
        const name = choice.dataset.input;
        const of = (selector) => $(`#inputForecastRows ${selector}[data-input="${CSS.escape(name)}"]`);
        const setting = { forecast: choice.value };
        for (const field of $$('#inputForecastRows .forecastSpan').filter((entry) => entry.dataset.input === name && !entry.hidden && Number(entry.value) > 0)) {
            setting[field.dataset.key] = Number((Number(field.value) * factor).toPrecision(12)); // number-display: a setting kept, not shown
        }
        const input = twin.inputs.find((candidate) => twin.run.nameOf(candidate.signal) === name);
        const label = input?.target?.label.replace(/^Shared · /, '') ?? name;
        // A plan written while another choice is in use is kept with it (and scored beside it), when it reads as a plan.
        if (choice.value !== 'plan' && of('.forecastPlan').value.trim()) {
            const scale = inputScale(twin, input?.target?.unit);
            const parsed = parsePlan(of('.forecastPlan').value, of('.forecastRepeat').value);
            let timeZone = of('.forecastZone').value.trim() || ownTimeZone();
            try {
                timeZone = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
            } catch {
                timeZone = null;
            }
            if (!parsed.error && timeZone) setting.plan = { repeat: of('.forecastRepeat').value, timeZone, points: parsed.points.map((point) => ({ ...point, value: scale.kept(point.value) })) };
        }
        const follow = of('.forecastState');
        if (choice.value !== 'model' && follow.dataset.chosen && Number(follow.value) > 0 && !follow.selectedOptions[0]?.disabled) setting.state = Number(follow.value);
        if (choice.value === 'plan') {
            const scale = inputScale(twin, input?.target?.unit);
            const repeat = of('.forecastRepeat').value;
            const parsed = parsePlan(of('.forecastPlan').value, repeat);
            let timeZone = of('.forecastZone').value.trim() || ownTimeZone();
            try {
                timeZone = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
            } catch {
                problem ??= t('twin.engineer.forecast.badZone', { label, zone: timeZone });
            }
            if (parsed.error) problem ??= t('twin.engineer.forecast.planProblem', { label, problem: parsed.error });
            else setting.plan = { repeat, timeZone, points: parsed.points.map((point) => ({ ...point, value: scale.kept(point.value) })) };
        }
        if (choice.value === 'model') {
            const state = Number(follow.value);
            const refused = follow.selectedOptions[0]?.dataset.why;
            if (refused) problem ??= t('twin.engineer.forecast.cannotFollow', { label, state: follow.selectedOptions[0].dataset.label, why: refused });
            else if (!(state > 0)) problem ??= follow.options.length ? t('twin.engineer.forecast.chooseFollowed', { label }) : t('twin.engineer.forecast.nothingDrives', { label });
            else setting.state = state;
        }
        if (choice.value === 'hold' && !setting.plan && !setting.state) continue;
        inputs[name] = setting;
    }
    return { inputs, problem };
}

// ---- Timing ------------------------------------------------------------------------------------------------------------------------
// The window, the time between moves and the forecast, in the unit that reads at the twin's scale: seconds for a motor that moves
// every second, minutes for a tank that moves every ten, hours for one that moves every hour or more. The time step is in seconds.
const timingFields = ['#timingWindow', '#timingStride', '#timingHorizon', '#timingTrend'];
const timingUnitOf = (stride) => (stride < 60 ? 1 : stride < 3600 ? 60 : 3600);

function showTimingUnit(factor) {
    $('#timingUnit').value = String(factor);
    $('#timingUnit').dataset.factor = String(factor);
    for (const name of $$('.timingUnitName')) name.textContent = { 1: 's', 60: 'min', 3600: 'h' }[factor]; // i18n-ignore: unit symbols
}

// The twin's timing as it runs, in the form (the timing chosen from a live source's first readings arrives while it may be open).
export function showTiming(twin) {
    const live = twin.run.live;
    const factor = timingUnitOf(live.stride);
    showTimingUnit(factor);
    for (const [field, key] of [['#timingWindow', 'window'], ['#timingStride', 'stride'], ['#timingHorizon', 'horizon'], ['#timingTrend', 'trendSpan']]) $(field).value = String(Number((live[key] / factor).toPrecision(12))); // number-display: a field's value
    $('#timingStep').value = String(live.timeStep);
    timingNote(twin, live);
}

// A time step longer than the one the model's own runs take, said: a stiff model (a motor's current, which settles in milliseconds)
// can run away at a longer one, its values growing without end.
function timingNote(twin, live) {
    const own = twin.outline.timeStep;
    const longer = own && live.timeStep > own * (1 + 1e-9);
    $('#timingNote').className = longer ? 'status warning' : 'status';
    $('#timingNote').textContent = longer ? t('twin.engineer.stepLonger', { own: formatSpan(own) }) : '';
}

// Settings changed, to be taken when the twin starts again; timing it could not run with is said at once, and the twin is not stopped
// for it.
function markDirty() {
    dirty = true;
    const twin = currentTwin();
    const problem = twin ? timingProblem(liveFromForm(twin)) ?? inputsFromForm(twin, Number($('#timingUnit').value) || 60).problem : null;
    if (twin) timingNote(twin, liveFromForm(twin));
    $('#restartTwin').disabled = Boolean(problem);
    $('#restartNote').className = problem ? 'status warning' : 'status';
    $('#restartNote').textContent = problem ?? (twin?.run.source.kind === 'recording'
        ? t('twin.engineer.takenReplay')
        : t('twin.engineer.takenLive'));
}

// ---- Tunable parameters ------------------------------------------------------------------------------------------------------------
function renderTunable(twin) {
    const tracked = new Set(twin.settings.estimator?.parameters ?? []);
    const parameters = twin.outline.tunable;
    if (!parameters.length) {
        $('#tunableRows').replaceChildren(element('p', { className: 'hint', textContent: t('twin.engineer.nothingTunable') }));
        return;
    }
    $('#tunableRows').replaceChildren(...parameters.map((parameter) => {
        // The relationship it belongs to, when that says more than its own name does.
        const owner = parameter.owner !== parameter.name ? parameter.owner : '';
        const label = element('label', { textContent: `${parameter.name} ` }, element('small', { textContent: [owner, parameter.unit].filter(Boolean).join(' · ') }));
        const row = element('div', { className: 'tunableRow' }, label);
        row.dataset.parameterId = String(parameter.parameterId);
        if (tracked.has(parameter.parameterId)) {
            row.append(element('span', { className: 'trackedValue', textContent: t('twin.engineer.tracked') }), element('small', { textContent: t('twin.engineer.trackedHint') }));
            return row;
        }
        const step = (parameter.maximum - parameter.minimum) / 200;
        const range = element('input', { type: 'range', min: String(parameter.minimum), max: String(parameter.maximum), step: String(step), value: String(parameter.value) });
        const number = element('input', { type: 'number', min: String(parameter.minimum), max: String(parameter.maximum), step: 'any', value: String(Number(parameter.value.toPrecision(6))) }); // number-display: a field's value
        range.setAttribute('aria-label', t('twin.engineer.rangeLabel', { name: parameter.name, minimum: parameter.minimum, maximum: parameter.maximum }));
        number.setAttribute('aria-label', t('twin.engineer.valueLabel', { name: parameter.name }));
        range.addEventListener('input', () => { number.value = String(Number(Number(range.value).toPrecision(6))); }); // number-display: a field's value
        const set = (value) => setParameter(parameter, value, [range, number]);
        range.addEventListener('change', () => set(Number(range.value)));
        number.addEventListener('change', () => set(Number(number.value)));
        row.append(number, range);
        return row;
    }));
}

// A tunable parameter set: the twin runs on with it from its latest move, and the model keeps it.
async function setParameter(parameter, value, fields) {
    const twin = currentTwin();
    if (!twin?.running || !twin.cycles.length) return;
    if (!Number.isFinite(value) || value < parameter.minimum || value > parameter.maximum) {
        addEvent('lean', t('twin.engineer.event.stays', { name: parameter.name, value: shown(parameter.value) }), t('twin.engineer.event.outside', { value: shown(value), minimum: shown(parameter.minimum), maximum: shown(parameter.maximum) }));
        for (const field of fields) field.value = String(parameter.value);
        return;
    }
    // The field's change said again with the value it already has (a field committing once more as it loses focus): nothing to set.
    if (value === parameter.value) return;
    const at = twin.cycles.at(-1);
    const from = parameter.value;
    let applied;
    try {
        applied = await host.api.liveTwin.applyRefit([{ parameterId: parameter.parameterId, value }], at.index);
    } catch (error) {
        addEvent('bad', t('twin.engineer.event.notSet', { name: parameter.name }), cleanError(error));
        return;
    }
    parameter.value = value;
    for (const field of fields) field.value = String(field.type === 'number' ? Number(value.toPrecision(6)) : value); // number-display: a field's value
    const kept = await keepInModel(twin, [{ parameterId: parameter.parameterId, value }]);
    // Said at the one time the strips mark it: where the twin's record starts with it.
    const takesEffect = Number.isFinite(applied?.takesEffect) ? applied.takesEffect : at.now;
    addEvent('info', t('twin.engineer.event.set', { name: parameter.name, from: shown(from), to: `${shown(value)}${parameter.unit ? ` ${parameter.unit}` : ''}` }), t('twin.engineer.event.runsOn', { time: dataClock(takesEffect), kept }), takesEffect);
}

// Values kept in the model, in the project window (an undoable edit there); the twin's own copy follows, and the model's change that
// comes back is expected, not offered.
async function keepInModel(twin, values) {
    try {
        const outcome = await host.askProject('keepValues', values);
        if (!outcome?.applied && !outcome?.unchanged) return t('twin.engineer.modelLeft', { reason: outcome?.message ?? t('twin.engineer.noAnswer') });
    } catch (error) {
        return t('twin.engineer.modelLeft', { reason: cleanError(error) });
    }
    twin.outline = withOutlineValues(twin.outline, values);
    return t('twin.engineer.keptToo');
}

// ---- Refit on the latest window ---------------------------------------------------------------------------------------------------
async function runRefit() {
    const twin = currentTwin();
    if (!twin?.running || refit?.running) return;
    $('#refitRows').replaceChildren();
    $('#refitApply').hidden = true;
    $('#refitKeep').hidden = true;
    $('#refitStatus').className = 'status';
    refit = { running: true };
    refreshButtons(twin);
    $('#refitStatus').textContent = t('twin.engineer.refitting');
    try {
        // Planned and run by the main process, on the session's own model (docs/proposals/twinFollowedStates.md, "What the twin's window
        // is given"): the values found come back, with what they were.
        const found = await host.api.liveTwin.refit();
        const plan = { anchor: found.anchor, now: found.now, cycle: found.cycle, tunable: found.tunable };
        refit = { plan, report: { finalParameters: found.values } };
        refit.rows = found.rows.map((row) => (row.kind === 'state'
            ? t('twin.engineer.refitState', { name: row.label, time: dataClock(plan.anchor), from: shown(row.from), to: shown(row.to) })
            : `${row.name}: ${shown(row.from)} → ${shown(row.to)}${row.unit ? ` ${row.unit}` : ''}`));
        $('#refitRows').replaceChildren(...refit.rows.map((text) => element('div', { textContent: text })));
        $('#refitStatus').className = 'status good';
        $('#refitStatus').textContent = t('twin.engineer.refitFound');
    } catch (error) {
        refit = null;
        $('#refitStatus').className = 'status warning';
        $('#refitStatus').textContent = t('twin.engineer.refitFailed', { error: cleanError(error) });
    } finally {
        if (currentTwin() === twin) refreshButtons(twin);
    }
}

async function applyRefit(keep) {
    const twin = currentTwin();
    if (!twin || !refit?.report) return;
    const { plan, report, rows } = refit;
    $('#refitApply').hidden = true;
    $('#refitKeep').hidden = true;
    // Stopped: kept in the model only, for the twin's next run.
    if (!twin.running) {
        if (!keep) return;
        refit = null;
        const parameterIds = new Set(plan.tunable.filter((entry) => entry.kind === 'parameter').map((entry) => entry.id));
        const kept = await keepInModel(twin, report.finalParameters.filter((entry) => parameterIds.has(entry.parameterId)));
        renderTunable(twin);
        $('#refitStatus').className = 'status good';
        $('#refitStatus').textContent = t('twin.engineer.refitKept');
        addEvent('info', t('twin.engineer.event.refitKept'), `${rows.join('; ')}; ${kept}`, plan.now);
        return;
    }
    let applied;
    try {
        applied = await host.api.liveTwin.applyRefit(report.finalParameters, plan.cycle);
    } catch (error) {
        $('#refitStatus').className = 'status warning';
        $('#refitStatus').textContent = t('twin.engineer.refitNotApplied', { error: cleanError(error) });
        return;
    }
    refit = null;
    let kept = '';
    if (keep) {
        const parameterIds = new Set(plan.tunable.filter((entry) => entry.kind === 'parameter').map((entry) => entry.id));
        kept = `; ${await keepInModel(twin, report.finalParameters.filter((entry) => parameterIds.has(entry.parameterId)))}`;
        renderTunable(twin);
    }
    // One time for it, the one the strips mark: where the twin's record starts with the new values. (The window it was fitted on is
    // said as a span, so it is not read as a second time it took effect.)
    const takesEffect = Number.isFinite(applied?.takesEffect) ? applied.takesEffect : plan.now;
    $('#refitStatus').className = 'status good';
    $('#refitStatus').textContent = t('twin.engineer.refitApplied', { time: dataClock(takesEffect) });
    addEvent('info', t('twin.engineer.event.refitApplied'), t('twin.engineer.event.refitAppliedDetail', { rows: rows.join('; '), from: dataClock(plan.anchor), to: dataClock(plan.now), time: dataClock(takesEffect), kept }), takesEffect);
}

// ---- The warning --------------------------------------------------------------------------------------------------------------------
// The warning as a rate, in the unit of time that suits the span the drift is judged over (kept in the signal's unit an hour).
function showAlert(twin, unit) {
    const first = twin.tiles[0];
    const per = rateUnit(twin.run.live.trendSpan ?? 3600);
    $('#alertLabel').textContent = twin.tiles.length > 1
        ? t('twin.engineer.alertLabelMany', { rate: `${unit ? `${unit} ` : ''}${per.word}`, signal: first?.target?.label ?? first?.signal })
        : t('twin.engineer.alertLabelOne', { rate: `${unit ? `${unit} ` : ''}${per.word}` });
    $('#alertHint').textContent = t('twin.engineer.alertHint', { span: spanText(twin.run.live.trendSpan ?? 3600) });
    const rate = twin.run.live.alertRate;
    $('#alertAmount').value = rate > 0 ? String(Number((rate * per.seconds / 3600).toPrecision(2))) : ''; // number-display: a field's value
}

async function setAlert() {
    const twin = currentTwin();
    if (!twin) return;
    const text = $('#alertAmount').value.trim();
    const amount = Number(text);
    const per = rateUnit(twin.run.live.trendSpan ?? 3600);
    const perHour = amount * 3600 / per.seconds;
    const tolerance = twin.tiles[0]?.tolerance;
    const alertAt = text !== '' && amount > 0 && tolerance > 0 ? perHour / tolerance : null;
    const modelUnit = twin.tiles[0]?.target?.unit ?? '';
    const shownUnit = modelUnit === 'K' && twin.layout?.temperature !== 'K' ? '°C' : modelUnit;
    const unit = shownUnit ? ` ${shownUnit}` : '';
    try {
        if (twin.running) await host.api.liveTwin.setAlert(alertAt);
    } catch (error) {
        addEvent('lean', t('twin.engineer.event.warningNotChanged'), cleanError(error));
        return;
    }
    twin.settings = { ...twin.settings, alertAt };
    twin.run.live.alertRate = alertAt === null ? 0 : perHour;
    host.saveLive({ alertRate: twin.run.live.alertRate });
    addEvent('info', alertAt === null ? t('twin.engineer.event.noWarning') : t('twin.engineer.event.warningSet', { rate: `${shown(amount)}${unit} ${per.word}` }), t('twin.engineer.event.warningDetail', { span: spanText(twin.run.live.trendSpan ?? 3600) }));
}

// ---- What each move does with each measured signal, and what the estimator tracks ------------------------------------------------
function renderCorrections(twin) {
    const live = twin.run.live;
    $('#correctionRows').replaceChildren(...twin.tiles.map((tile) => {
        const correction = live.corrections[tile.name];
        const choice = element('select');
        choice.dataset.signal = tile.name;
        choice.setAttribute('aria-label', t('twin.engineer.correctionLabel', { name: tile.target?.label ?? tile.name }));
        choice.append(...['reset', 'nudge', 'watch', 'estimate'].map((value) => new Option(t(`twin.engineer.correction.${value}`), value)));
        choice.value = correction?.estimate ? 'estimate' : correction?.gain === 0 ? 'watch' : correction && correction.gain < 1 ? 'nudge' : 'reset';
        const gain = element('input', { type: 'number', min: '0.01', max: '0.99', step: '0.05', value: String(correction?.gain > 0 && correction.gain < 1 ? correction.gain : 0.3) });
        gain.dataset.signal = tile.name;
        gain.setAttribute('aria-label', t('twin.engineer.gainLabel', { name: tile.target?.label ?? tile.name }));
        gain.hidden = choice.value !== 'nudge';
        const noise = element('input', { type: 'number', min: '0', step: 'any', placeholder: t('twin.engineer.noisePlaceholder'), value: correction?.noise ? String(correction.noise) : '', title: t('twin.engineer.noiseTitle') });
        noise.dataset.noise = tile.name;
        noise.setAttribute('aria-label', t('twin.engineer.noiseLabel', { name: tile.target?.label ?? tile.name }));
        noise.hidden = choice.value !== 'estimate';
        choice.addEventListener('change', () => {
            gain.hidden = choice.value !== 'nudge';
            noise.hidden = choice.value !== 'estimate';
            refreshTracking();
            markDirty();
        });
        gain.addEventListener('change', () => markDirty());
        noise.addEventListener('change', () => markDirty());
        return element('div', { className: 'correctionRow' }, element('span', { textContent: tile.target?.label ?? tile.name }), choice, gain, noise);
    }));
    engineerTabChanged();
    // How far each state may drift in an hour, beyond what the model says: empty for the estimator's own choice, shown as a hint.
    const used = new Map((twin.cycles.at(-1)?.estimate?.states ?? []).map((entry) => [entry.stateId, entry.drift]));
    $('#driftRows').replaceChildren(...host.states().map((candidate) => {
        const field = element('input', { type: 'number', min: '0', step: 'any', value: live.drift?.[candidate.id] ? String(live.drift[candidate.id]) : '', placeholder: used.has(candidate.id) ? shown(used.get(candidate.id)) : t('twin.engineer.driftOwn') });
        field.dataset.stateId = String(candidate.id);
        field.setAttribute('aria-label', t('twin.engineer.driftLabel', { name: candidate.label }));
        field.addEventListener('change', () => markDirty());
        const row = element('label', { className: 'field inline' }, element('span', { textContent: `${candidate.label}${candidate.unit ? ` (${candidate.unit})` : ''}` }), field);
        row.dataset.words = `${candidate.label} ${candidate.symbol ?? ''} ${candidate.unit ?? ''}`.toLowerCase();
        return row;
    }));
    // Of many states, those with a value and those found by searching: every row is kept, as the twin is started again from all of them.
    const many = document.querySelectorAll('#driftRows label').length > 20;
    document.getElementById('driftSearch').hidden = !many;
    const narrow = () => {
        const words = document.getElementById('driftSearch').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
        for (const row of document.querySelectorAll('#driftRows label')) {
            const set = Number(row.querySelector('input').value) > 0;
            row.hidden = many && !set && !(words.length && words.every((word) => row.dataset.words.includes(word)));
        }
    };
    document.getElementById('driftSearch').oninput = narrow;
    narrow();
    const tracked = new Set(live.untracked);
    $('#trackRows').replaceChildren(...twin.outline.tunable.map((parameter) => {
        const box = element('input', { type: 'checkbox', checked: !tracked.has(parameter.parameterId) });
        box.dataset.parameterId = String(parameter.parameterId);
        box.addEventListener('change', () => markDirty());
        return element('label', {}, box, `${parameter.name}`, element('small', { textContent: ` ${parameter.owner}` }));
    }));
    refreshTracking();
}

function refreshTracking() {
    const estimating = $$('#correctionRows select').some((choice) => choice.value === 'estimate');
    $('#trackBlock').hidden = !estimating;
    $('#trackParameters').hidden = !$$('#trackRows input').length;
}

function liveFromForm(twin) {
    const corrections = {};
    for (const choice of $$('#correctionRows select')) {
        const name = choice.dataset.signal;
        if (choice.value === 'estimate') {
            const noise = Number($(`#correctionRows input[data-noise="${CSS.escape(name)}"]`).value);
            corrections[name] = noise > 0 ? { estimate: true, noise } : { estimate: true };
        }
        else if (choice.value === 'watch') corrections[name] = { gain: 0 };
        else if (choice.value === 'nudge') {
            const gain = Number($(`#correctionRows input[data-signal="${CSS.escape(name)}"]`).value);
            corrections[name] = { gain: gain > 0 && gain < 1 ? gain : 0.3 };
        }
    }
    const factor = Number($('#timingUnit').value) || 60;
    // In seconds, rounded off the unit's conversion (0.1 min is 6 s, not 6.000000000000001).
    const span = (selector, fallback) => {
        const value = Number($(selector).value);
        return value > 0 ? Number((value * factor).toPrecision(12)) : fallback; // number-display: a setting kept, not shown
    };
    return {
        ...twin.run.live,
        window: span('#timingWindow', twin.run.live.window), stride: span('#timingStride', twin.run.live.stride), horizon: span('#timingHorizon', twin.run.live.horizon),
        trendSpan: span('#timingTrend', twin.run.live.trendSpan),
        timeStep: Number($('#timingStep').value) > 0 ? Number($('#timingStep').value) : twin.run.live.timeStep,
        corrections,
        members: Math.round(Number($('#members').value)) || 32,
        untracked: $$('#trackRows input').filter((box) => !box.checked).map((box) => Number(box.dataset.parameterId)),
        inputs: inputsFromForm(twin, factor).inputs,
        inputUncertainty: $('#inputUncertainty').checked,
        late: $('#lateMode').value === 'never' ? { mode: 'never' }
            : $('#lateMode').value === 'within' && Number($('#lateAmount').value) > 0 ? { mode: 'within', seconds: 60 * Number($('#lateAmount').value) } : null,
        drift: Object.fromEntries($$('#driftRows input').filter((field) => Number(field.value) > 0).map((field) => [field.dataset.stateId, Number(field.value)]))
    };
}

async function restart() {
    const twin = currentTwin();
    if (!twin || !dirty) return;
    const live = liveFromForm(twin);
    if (timingProblem(live) || inputsFromForm(twin, Number($('#timingUnit').value) || 60).problem) return markDirty();
    dirty = false;
    $('#restartTwin').disabled = true;
    $('#restartNote').textContent = '';
    await host.restartWith(live);
}
