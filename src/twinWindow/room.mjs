/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The control room (docs/proposals/controlRoom.md, "The control room"): the health of the twin and its source along the top; a tile
// for every measured signal, arranged, widened, pinned and hidden as a person likes and kept with the project; under them the inputs
// as they were received, what the twin infers of what no sensor measures, and the events. Time can be scrubbed back through the moves
// the twin has made. "Try something" opens a sandbox from now, which never changes the twin, and keeps what was tried as a draft
// scenario. A change to the model in the project window is offered to the engineer to apply.

import { $, $$, ago, clock, cleanError, dataClock, dataTime, element, formatSpan, plotLayout, plural, rateUnit, readable, shown, spanText, sparkline, stepOf, timingText, trendFloor, trendOf, valueAt } from './common.mjs';
import { engineerCycle, engineerOpened, engineerTabChanged, engineerWaits, showEngineer, showTiming, engineerOn } from './engineer.mjs';
import { liveRange } from '../inputBindings.mjs';
import { forecastLabels } from '../inputForecast.mjs';
import { plotColors } from '../plotColors.mjs';
import { arrangeTabs } from './tabs.mjs';
import { isStateStrip } from '../twinTabs.mjs';
import { createHumanInput } from '../renderer/humanInput.mjs';
import { createSteering } from '../renderer/inputSteering.mjs';
import { formatNumber } from '../i18n.mjs';

const keptCycles = 1000;
// Readings of a signal held here, between this many and twice as many: what came before them is read from the twin's record to be drawn.
const keptReadings = 4000;
const olderPoints = 2000; // drawn of what is read from the record, for a signal
// How much of a forecast an input handed to the model may be held at its limits before the room stops calling the twin in step.
const heldShare = 0.25;
// A jump or a tolerance to two figures: a difference read at a glance.
const brief = (value) => (Number.isFinite(value) ? Number(value.toPrecision(2)).toString() : '—');
let host = null;
let twin = null;
// The controls a person steers the sandbox with (docs/proposals/humanInputBinding.md): this window reads its own devices, since a
// gamepad is read only by the window in front; the bindings are the ones the project window uses, matched by symbol.
let steering = null;
let sandboxTargets = [];

export const currentTwin = () => twin;

// host: { api, state (the window's), candidates(), projectName(), saveLayout(layout), saveRecord(record), backToSetup(), replayRecording(path),
//         askProject(action, payload), reportStatus(status) }
export function initRoom(given) {
    host = given;
    $('#roomStop').addEventListener('click', () => host.api.liveTwin.stop());
    $('#roomSetup').addEventListener('click', async () => {
        if (twin?.running && !window.confirm('Go back to the setup? The twin stops.')) return;
        await closeSandbox();
        await host.api.liveTwin.stop();
        twin = null;
        reportStatus();
        host.backToSetup();
    });
    $('#timeScrub').addEventListener('input', () => {
        if (!twin) return;
        const index = Number($('#timeScrub').value);
        twin.view = index >= twin.cycles.length - 1 ? null : index;
        renderView();
    });
    $('#hiddenTiles').addEventListener('click', () => {
        if (!twin) return;
        twin.layout.hidden = [];
        buildTiles();
        saveLayout();
        renderView();
    });
    $('#trendColumn').addEventListener('pointermove', (event) => showCursor(event));
    $('#trendColumn').addEventListener('pointerleave', () => hideCursor());
    $('#trendScroll').addEventListener('scroll', () => { hideCursor(); markMoreBelow(); });
    // The column scrolls when its strips do not all fit: a fade at its foot says there is more below.
    new ResizeObserver(() => markMoreBelow()).observe($('#trendScroll'));
    new MutationObserver(() => markMoreBelow()).observe($('#trendScroll'), { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    $('#healthDrift').addEventListener('click', () => { if (twin?.layout.tabs) openTab('overview'); });
    $('#arrangeTabs').addEventListener('click', async () => {
        if (!twin) return;
        const signals = [
            ...twin.tiles.map((tile) => ({ name: tile.name, label: tile.target?.label ?? tile.name, kind: 'measured', group: tile.target ? host.whereIs(tile.target) : '' })),
            ...twin.inputs.map((input) => ({ name: twin.run.nameOf(input.signal), label: input.target?.label?.replace(/^Shared · /, '') ?? input.signal, kind: 'input', group: 'Inputs' }))
        ];
        const arranged = await arrangeTabs({ signals, tabs: twin.layout.tabs ?? null });
        if (arranged === undefined) return;
        if (arranged) twin.layout.tabs = arranged;
        else delete twin.layout.tabs;
        saveLayout();
        twin.tab = arranged ? (arranged.some((tab) => tab.name === twin.tab) ? twin.tab : 'overview') : null;
        showTab();
        renderView();
    });
    // Operator and Engineer are one switch: Operator is the engineer's view off.
    $('#operatorToggle').addEventListener('click', () => {
        if ($('#engineerToggle').getAttribute('aria-pressed') === 'true') $('#engineerToggle').click();
    });
    $('#engineerToggle').addEventListener('click', () => {
        const on = $('#engineerToggle').getAttribute('aria-pressed') !== 'true';
        $('#engineerToggle').setAttribute('aria-pressed', String(on));
        $('#operatorToggle').setAttribute('aria-pressed', String(!on));
        // The engineer's view takes the events' place in the sidebar while it is on.
        $('#sidebar').classList.toggle('engineering', on);
        showEngineer(on);
        refreshBanner();
        // The tiles take the room that is left.
        setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    });
    $('#modelApply').addEventListener('click', () => applyModelChange());
    $('#modelDismiss').addEventListener('click', () => {
        if (!twin?.pending) return;
        twin.dismissed = twin.pending?.change ?? null;
        $('#modelBanner').hidden = true;
    });
    $('#trySomething').addEventListener('click', () => openSandbox());
    $('#sandboxFollow').addEventListener('click', () => (twin?.sandbox?.following ? stopFollowing() : followControls()));
    $('#sandboxPace').addEventListener('change', () => {
        // A new pace counts from now, so the sandbox does not leap to catch up with it.
        const following = twin?.sandbox?.following;
        if (following) Object.assign(following, { startedWall: performance.now(), startedModel: twin.sandbox.startedAt + twin.sandbox.ranFor });
    });
    const humanInput = createHumanInput();
    steering = createSteering({
        humanInput, store: host.api.inputBindings, modelName: () => host.projectName?.() ?? '',
        status: (text) => { $('#sandboxStatus').className = 'status'; $('#sandboxStatus').textContent = text; }
    });
    steering.onChanged(() => refreshFollowOffer());
    steering.load();
    window.__debugSteering = { steering, devices: humanInput.simulated };
    $('#sandboxRun').addEventListener('click', () => runSandbox());
    $('#sandboxBack').addEventListener('click', () => closeSandbox());
    $('#scenariosToggle').addEventListener('click', () => { $('#scenarioList').hidden = !$('#scenarioList').hidden; });
    // A status chip shortened to fit says all of itself when pointed at, unless it already has a tooltip of its own saying more.
    const chipTitles = new MutationObserver((changes) => {
        for (const change of changes) {
            const chip = change.target.nodeType === Node.ELEMENT_NODE ? change.target : change.target.parentElement;
            if (!chip?.classList.contains('healthItem') || (chip.title && chip.title !== chip.dataset.textTitle)) continue;
            chip.title = chip.textContent;
            chip.dataset.textTitle = chip.textContent;
        }
    });
    for (const chip of $$('#health .healthItem')) chipTitles.observe(chip, { childList: true, characterData: true, subtree: true });
    $('#timeSpan').addEventListener('change', () => {
        if (!twin) return;
        const value = $('#timeSpan').value;
        setSpan(value === 'recent' ? 'recent' : value === 'all' ? 'all' : Number(value));
    });
    initTimeBar();
    $('#temperatureUnit').addEventListener('click', () => {
        if (!twin) return;
        twin.layout.temperature = twin.layout.temperature === 'K' ? 'C' : 'K';
        refreshTemperatureButton();
        saveLayout();
        renderView();
    });
}

// run: { settings, source, sourceLabel, logFileName, nameOf(signal) → the setup's name for it, layout, document }
export function openRoom(run) {
    $('#setup').hidden = true;
    $('#room').hidden = false;
    const { settings } = run;
    const candidates = host.candidates();
    const state = (stateId) => candidates.find((candidate) => candidate.kind === 'state' && candidate.id === stateId);
    const parameter = (parameterId) => candidates.find((candidate) => candidate.kind === 'parameter' && candidate.id === parameterId);
    twin = {
        run, settings, running: true, cycles: [], firstIndex: 0, events: [], startedAt: new Date(), drift: 'good', drifts: {}, stats: { skipped: 0, recoveries: 0 }, view: null,
        layout: { order: [], wide: [], tall: [], pinned: [], hidden: [], strips: [], ...structuredClone(run.layout ?? {}) },
        tiles: settings.mapping.filter((entry) => entry.role === 'output').map((entry) => ({
            signal: entry.signal, name: run.nameOf(entry.signal), target: state(entry.stateId), measured: new Map(), tolerance: settings.tolerances[entry.signal],
            estimated: Boolean(settings.corrections?.[entry.signal]?.estimate)
        })),
        inputs: settings.mapping.filter((entry) => entry.role === 'input').map((entry) => ({ signal: entry.signal, target: parameter(entry.parameterId), readings: new Map() })),
        firstTime: Infinity,    // the first reading's, of any signal
        older: new Map(),       // name → { start, end, samples }, read from the record
        olderWanted: new Map(), // name → { start, end }, to be read
        inferred: new Map(),    // stateId → { target, history: Map(time → value), spreads: Map(time → spread) }
        tracked: new Map(),     // parameterId → { name, unit, history: Map(time → value), spreads }
        // The outline of the model the twin runs (src/twinOutline.mjs), as the project window gave it when the twin took the model; a
        // change to the model there is offered as `pending`, { revision, change }, `change` said in words by the project window.
        outline: run.outline, pending: null, dismissed: null,
        sandbox: null, scenarios: []
    };
    twin.tab = twin.layout.tabs?.length ? 'overview' : null;
    showTab();
    refreshTemperatureButton();
    // Run ahead starts at the twin's own forecast horizon, in whole minutes: an hour for the tank, a minute for the motor (an hour of a
    // motor is millions of steps, and tells nothing its first minute does not).
    $('#sandboxMinutes').value = String(Math.max(1, Math.round((settings.horizon ?? 3600) / 60)));
    // A span kept with the project that this menu does not offer (written by hand, say) is still used; the menu then shows Recent.
    $('#timeSpan').value = String(twin.layout.span ?? 'recent');
    if (!$('#timeSpan').value) $('#timeSpan').value = 'recent';
    $('#healthTwin').className = 'healthItem';
    // A live source's pace is learnt from its first readings, which choose the timing.
    $('#healthTwin').textContent = settings.timingFromReadings ? 'Starting the twin: reading how often the data comes…' : 'Starting the twin…';
    $('#healthSource').className = 'healthItem';
    $('#healthSource').textContent = run.sourceLabel;
    $('#healthDrift').textContent = '';
    $('#roomStatus').textContent = '';
    $('#modelBanner').hidden = true;
    $('#sandboxBar').hidden = true;
    $('#timeScrub').max = '0';
    $('#timeScrub').value = '0';
    renderInputs();
    $('#inferredRows').replaceChildren(element('p', { className: 'empty', textContent: 'Waiting for the twin\'s first move.' }));
    $('#eventsList').replaceChildren();
    // Started again by the engineer: what happened before stays in the list, and the restart is said.
    for (const event of [...(run.carried?.events ?? [])].reverse()) showEvent(event);
    if (run.carried?.said) addEvent('info', ...run.carried.said);
    addEvent('info', 'The twin started', run.sourceLabel);
    engineerOpened(twin);
    refreshScenarios();
    reportStatus();
    // While the first move is to come, what waits for it says about how long, counted down.
    clearInterval(waitTimer);
    waitTimer = setInterval(() => {
        if (!twin?.running || twin.cycles.length) {
            clearInterval(waitTimer);
            waitTimer = null;
        }
        refreshWaits();
    }, 1000);
}
let waitTimer = null;

// ---- What is drawn, and when (docs/proposals/twinFollowedStates.md, "Drawing it") ------------------------------------------------
// Only what is in view is drawn: a strip, an input or a row out of view is drawn when it comes into view. And a move that comes while
// the last drawing is still fresh waits for the next, so a burst of moves (a recording played fast, a twin catching up) is drawn once,
// and the window is never kept drawing more than about half the time.
const inView = new WeakSet();
// Watched, and not yet reported on by the observer (just made): measured together before a drawing (measureUnseen).
const unseen = new Set();
let nearView = new WeakSet();
const seen = new IntersectionObserver((entries) => {
    let entered = false;
    for (const entry of entries) {
        entry.target.dataset.seen = 'true';
        unseen.delete(entry.target);
        if (entry.isIntersecting) {
            entered ||= !inView.has(entry.target) && entry.target.dataset.stale === 'true';
            inView.add(entry.target);
        } else inView.delete(entry.target);
    }
    if (entered) scheduleView();
}, { rootMargin: '200px 0px' });
const watchView = (element) => {
    if (!element) return;
    element.dataset.stale = 'true';
    unseen.add(element);
    seen.observe(element);
};
// What the observer has not reported on yet, measured all at once (one layout, before anything is drawn), against what scrolls it:
// near the view, within the observer's margin, is drawn now; the rest when it comes into view, as the observer says. A tab of two
// hundred strips draws the few on the screen, not every one. Something with no size (inside what is hidden) is drawn, as before.
function measureUnseen() {
    nearView = new WeakSet();
    const boxes = [];
    for (const element of unseen) {
        if (!element.isConnected) unseen.delete(element);
        else if (element.dataset.seen !== 'true') boxes.push([element, element.getBoundingClientRect(), element.closest('.trendScroll, .inferredRows')?.getBoundingClientRect() ?? null]);
    }
    for (const [element, box, view] of boxes) {
        const top = view?.top ?? 0;
        const bottom = view?.bottom ?? window.innerHeight;
        if ((!box.width && !box.height) || (box.bottom >= top - 200 && box.top <= bottom + 200)) nearView.add(element);
    }
}
// Whether to draw an element now: it is in view, or just made and near it; one that is not is drawn when it comes into view.
const drawNow = (element) => {
    if (inView.has(element) || (element.dataset.seen !== 'true' && nearView.has(element))) {
        element.dataset.stale = 'false';
        return true;
    }
    element.dataset.stale = 'true';
    return false;
};
let viewTimer = null;
let lastDrawn = { at: -Infinity, took: 0 };
function scheduleView() {
    if (viewTimer !== null) return;
    const wait = Math.max(0, lastDrawn.at + Math.min(1000, 1.5 * lastDrawn.took) - performance.now());
    // Drawn at once while the window keeps up; only moves that come faster than it draws wait, and are drawn together.
    if (wait === 0) {
        renderView();
        return;
    }
    viewTimer = setTimeout(() => requestAnimationFrame(() => {
        viewTimer = null;
        renderView();
    }), wait);
}

export function closeRoom() {
    $('#room').hidden = true;
    $('#setup').hidden = false;
}

// The twin couldn't start: the room is left, and its record kept.
export function abandonRoom() {
    twin = null;
    closeRoom();
}

// The twin's status for the project window's chip and its tutorial: running, its moves, drifting past the warning, and whether its latest
// forecast follows a plan that switches before the horizon (an input's dotted line steps, and the forecast turns with it).
function reportStatus() {
    const latest = twin?.cycles.at(-1);
    const planTurns = Object.values(latest?.projections ?? {}).some((projection) => projection.using === 'plan'
        && new Set([...(Number.isFinite(projection.last) ? [projection.last] : []), ...(projection.samples ?? []).map((sample) => sample.value)]).size > 1);
    host.reportStatus({ running: Boolean(twin?.running), moves: twin?.cycles.length ?? 0, alarm: twin?.drift === 'bad', planTurns });
    // Trying something starts from the twin's latest move, while it runs: once the log has been played or the twin stopped, it is not
    // offered, and says why.
    refreshWaits();
}
const trySomethingTitle = 'A copy of the twin from now, to try what an input would do; the twin itself is not changed';

// Why what works from the twin's latest move (trying something, a refit, setting a tunable value) cannot be done yet, in plain words, or
// null once it can: the twin stopped on an error, or stopped, or its first move is still to come, with about how long that takes. The
// first move comes once a window of data has arrived, so at the pace the data arrives at, about the window over that pace from the start.
export function notYet() {
    if (!twin) return null;
    if (twin.failed) return 'Not available: the twin stopped on an error (see Events). Setup, then Start, runs it again.';
    if (!twin.running) return twin.ended === 'played' ? 'Not available: the whole log has been played. Setup, then Start, plays it again.' : 'Not available: the twin was stopped. Setup, then Start, runs it again.';
    if (twin.cycles.length) return null;
    return `Available after the twin's first move · ${firstMoveIn()}`;
}
function firstMoveIn() {
    if (twin.settings.timingFromReadings && !twin.timingKnown) return 'once it has read how often the data comes';
    const speed = arrivingSpeed();
    if (!Number.isFinite(speed)) return 'in a moment, as the recording plays at full speed';
    const left = twin.settings.window / speed - (Date.now() - twin.startedAt.getTime()) / 1000;
    if (left < 5) return 'any moment now';
    return `about ${about(left)}${speed === 1 ? '' : ` at ${speed}×`}`;
}
// A wait, roughly, as a person says it.
function about(seconds) {
    if (seconds < 45) return `${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
    if (seconds < 90) return 'a minute';
    if (seconds < 3300) return `${Math.round(seconds / 60)} minutes`;
    if (seconds < 5400) return 'an hour';
    return `${Number((seconds / 3600).toFixed(1))} hours`;
}
// Each control that waits for the twin says why, beside or under it; the tutorial's ring goes to that line meanwhile.
function refreshWaits() {
    const why = notYet();
    $('#trySomething').disabled = !twin || Boolean(why) || Boolean(twin.sandbox);
    $('#trySomething').title = why ?? trySomethingTitle;
    // The sandbox open says itself; otherwise the reason, in a few words beside the button it is about (the bar is crowded), the whole
    // sentence, with how long until the first move, in its tooltip.
    const short = !why || twin?.sandbox ? '' : twin.running ? 'after the first move' : 'only while the twin runs';
    $('#tryWhy').hidden = !short;
    $('#tryWhy').textContent = short;
    $('#tryWhy').title = why ?? '';
    if (twin) engineerWaits(twin);
    // What can be pressed may have changed: a tutorial's ring moves to it at once.
    document.dispatchEvent(new CustomEvent('twinwaitschanged'));
}

// The speed the data arrives at: a file played at its pace, a recording replayed as fast as it can go, a live source at one second a
// second.
const arrivingSpeed = () => (Number.isFinite(twin.run.source.speed) ? twin.run.source.speed : twin.run.source.kind === 'recording' ? Infinity : 1);

// ---- How quantities are shown --------------------------------------------------------------------------------------------------
// The model keeps temperatures in kelvin; a room is read in degrees Celsius unless it is set to kelvin (the °C / K button, kept with
// the layout). at() converts a value, by() a difference (a jump, a tolerance, a spread), which a change of zero leaves alone.
function displayOf(unit) {
    if (unit === 'K' && twin?.layout.temperature !== 'K') return { unit: '°C', at: (value) => value - 273.15, by: (value) => value };
    return { unit: unit ?? '', at: (value) => value, by: (value) => value };
}

function refreshTemperatureButton() {
    const kelvin = twin.layout.temperature === 'K';
    const any = twin.tiles.some((tile) => tile.target?.unit === 'K') || [...twin.inferred.values()].some((entry) => entry.target?.unit === 'K');
    $('#temperatureUnit').hidden = !any;
    $('#temperatureUnit').textContent = kelvin ? 'K' : '°C';
    $('#temperatureUnit').title = kelvin ? 'Temperatures are shown in kelvin, as the model keeps them: show them in °C' : 'Temperatures are shown in °C: show them in kelvin, as the model keeps them';
}

// ---- Tiles, and how they are laid out ------------------------------------------------------------------------------------------
// ---- The model in the room (docs/proposals/twinFollowedStates.md, "The model in the room") ---------------------------------------------
// Each strip, row and input has a swatch of its node's colour on the canvas, so that the blue Bedroom is blue in both windows; a shared
// parameter, which has no one node, an outline.
let colours = { outline: null, byState: new Map() };
function colourOf(stateId) {
    if (colours.outline !== twin.outline) colours = { outline: twin.outline, byState: new Map((twin.outline?.states ?? []).map((state) => [state.id, state.color])) };
    return colours.byState.get(stateId) ?? null;
}
function swatch(target) {
    if (target?.kind === 'parameter') return element('span', { className: 'swatch shared', title: 'A shared parameter' });
    const colour = target?.kind === 'state' ? colourOf(target.id) : null;
    if (!colour) return null;
    const made = element('span', { className: 'swatch', title: 'Its node\'s colour on the canvas' });
    made.style.background = colour;
    return made;
}

// A followed state drawn as a strip (docs/proposals/twinFollowedStates.md, "The room with tabs"): named `state:<id>` where the layout keeps
// it, in a tab or, in a room with no tabs, in `layout.strips`. It is drawn from what the twin infers, not judged as a measured signal is,
// and leaves the list of what the twin infers while it is drawn.
const stateKey = (stateId) => `state:${stateId}`;
const stateIdOf = (name) => (isStateStrip(name) ? Number(name.slice(6)) : null);
function stateTiles() {
    const names = new Set([...(twin.layout.tabs ? twin.layout.tabs.flatMap((tab) => tab.items) : twin.layout.strips ?? [])].filter(isStateStrip));
    twin.stateTiles ??= new Map();
    return [...names].map((name) => {
        if (!twin.stateTiles.has(name)) {
            const stateId = stateIdOf(name);
            twin.stateTiles.set(name, { signal: name, name, stateId, followed: true, target: host.candidates().find((candidate) => candidate.kind === 'state' && candidate.id === stateId) ?? null });
        }
        return twin.stateTiles.get(name);
    });
}
const drawnAsStrip = (stateId) => Boolean(twin.stateTiles?.get(stateKey(stateId))?.element);
// A strip put in a tab: `move`, from the tab open (where it is dragged from); else also shown there.
function placeIn(name, tabName, { move = false } = {}) {
    const tab = tabNamed(tabName);
    if (!tab) return;
    if (!tab.items.includes(name)) tab.items.push(name);
    const open = twin.tab && twin.tab !== 'overview' && twin.tab !== tabName ? tabNamed(twin.tab) : null;
    if (move && open) open.items = open.items.filter((item) => item !== name);
    saveLayout();
    showTab();
    renderView();
}
// A followed state drawn as a strip, or no longer: in the room with no tabs, its strips; else the tab named.
function showAsStrip(stateId, tabName = null) {
    const name = stateKey(stateId);
    if (tabName) placeIn(name, tabName);
    else if (!twin.layout.strips.includes(name)) twin.layout.strips.push(name);
    saveLayout();
    buildTiles();
    renderView();
}
function removeStrip(name) {
    if (twin.layout.tabs) {
        const open = twin.tab && twin.tab !== 'overview' ? tabNamed(twin.tab) : null;
        if (open) open.items = open.items.filter((item) => item !== name);
    } else twin.layout.strips = twin.layout.strips.filter((item) => item !== name);
    saveLayout();
    buildTiles();
    renderView();
}
// The strip's place in the tabs, from its menu: moved from the tab open, or also shown in another.
function tabChoices(name, menuButton) {
    const tabs = twin.layout.tabs ?? [];
    if (!tabs.length) return [];
    const open = twin.tab && twin.tab !== 'overview' ? twin.tab : null;
    const others = tabs.filter((tab) => tab.name !== open);
    const without = tabs.filter((tab) => !tab.items.includes(name));
    return [
        ...(open && others.length ? [{ label: 'Move to…', run: () => openTileMenu(menuButton, others.map((tab) => ({ label: tab.name, run: () => placeIn(name, tab.name, { move: true }) }))) }] : []),
        ...(without.length ? [{ label: 'Also show in…', run: () => openTileMenu(menuButton, without.map((tab) => ({ label: tab.name, run: () => placeIn(name, tab.name) }))) }] : [])
    ];
}

function orderedTiles() {
    const { order, pinned } = twin.layout;
    const all = [...twin.tiles, ...stateTiles()];
    const rank = (tile) => (order.includes(tile.name) ? order.indexOf(tile.name) : order.length + all.indexOf(tile));
    return all.sort((a, b) => (pinned.includes(b.name) - pinned.includes(a.name)) || rank(a) - rank(b));
}

function saveLayout() {
    twin.layout.order = orderedTiles().map((tile) => tile.name);
    host.saveLayout(structuredClone(twin.layout));
}

function buildTiles() {
    closeTileMenu();
    const { tall, pinned, hidden } = twin.layout;
    const shownTiles = orderedTiles().filter((tile) => !hidden.includes(tile.name) && inColumn(tile.name));
    $('#tiles').replaceChildren(...shownTiles.map((tile) => {
        const label = tile.target?.label ?? tile.signal;
        const section = element('section', { className: `tile${tall.includes(tile.name) ? ' tall' : ''}${pinned.includes(tile.name) ? ' pinned' : ''}${tile.followed ? ' followed' : ''}`, draggable: true });
        section.dataset.signal = tile.signal;
        if (tile.target) section.dataset.glow = `state:${tile.target.id}`;
        const toggle = (list) => () => {
            twin.layout[list] = twin.layout[list].includes(tile.name) ? twin.layout[list].filter((name) => name !== tile.name) : [...twin.layout[list], tile.name];
            buildTiles();
            saveLayout();
            renderView();
        };
        const isPinned = pinned.includes(tile.name);
        const pinMark = isPinned ? element('span', { className: 'pinMark', title: 'Pinned to the top', innerHTML: icon(pinIcon) }) : null;
        const menuButton = element('button', { type: 'button', className: 'tileMenuButton', title: `Options for ${label}`, innerHTML: icon(moreIcon) });
        menuButton.setAttribute('aria-label', `Options for ${label}`);
        menuButton.setAttribute('aria-haspopup', 'menu');
        menuButton.setAttribute('aria-expanded', 'false');
        menuButton.addEventListener('click', (event) => {
            event.stopPropagation();
            openTileMenu(menuButton, [
                { label: 'Pin to the top', checked: isPinned, run: toggle('pinned') },
                { label: 'Taller', checked: tall.includes(tile.name), run: toggle('tall') },
                ...(tile.target ? [{ label: 'Show in model', run: () => host.askProject('showInModel', { stateId: tile.target.id }).catch(() => {}) }] : []),
                // The node's other states, followed from the next move and drawn from before (docs/proposals/twinFollowedStates.md).
                ...(tile.target && !tile.followed && host.followNear(tile.target.id).ids.length ? [{ label: 'Follow more here…', run: () => host.followMore(tile.target.id) }] : []),
                ...tabChoices(tile.name, menuButton),
                null,
                tile.followed ? { label: 'Remove the strip', title: 'It is still followed, and listed under What the twin infers', run: () => removeStrip(tile.name) } : { label: 'Hide this signal', danger: true, run: toggle('hidden') }
            ]);
        });
        // A strip's header: its name, what the twin makes of it (the facts), its value (at the pointer, or the latest), its options.
        const header = element('header', {},
            element('div', { className: 'stripName' }, element('span', { className: 'grip', textContent: '⋮⋮', title: 'Drag to move' }), pinMark, pinMark ? ' ' : null, swatch(tile.target), element('strong', { textContent: label }), ' ', element('small', { textContent: tile.followed ? 'followed, no sensor' : tile.name })),
            element('div', { className: 'facts' }),
            element('span', { className: 'tileEnd' }, element('span', { className: 'value', textContent: '—' }), menuButton));
        section.append(header, element('p', { className: 'tileWaiting', textContent: 'Waiting for the twin\'s first move.' }), element('div', { className: 'plot' }));
        // Dragged onto another tile, it takes that tile's place.
        section.addEventListener('dragstart', (event) => {
            event.dataTransfer.setData('text/plain', tile.name);
            event.dataTransfer.effectAllowed = 'move';
            section.classList.add('dragging');
        });
        section.addEventListener('dragend', () => section.classList.remove('dragging'));
        section.addEventListener('dragover', (event) => { event.preventDefault(); section.classList.add('dropTarget'); });
        section.addEventListener('dragleave', () => section.classList.remove('dropTarget'));
        section.addEventListener('drop', (event) => {
            event.preventDefault();
            section.classList.remove('dropTarget');
            moveTile(event.dataTransfer.getData('text/plain'), tile.name);
        });
        tile.element = section;
        watchView(section);
        return section;
    }));
    for (const tile of [...twin.tiles, ...(twin.stateTiles?.values() ?? [])]) if (!shownTiles.includes(tile)) tile.element = null;
    tellDetailed();
    $('#hiddenTiles').hidden = hidden.length === 0;
    $('#hiddenTiles').textContent = `Show ${plural(hidden.length, 'hidden signal')}`;
}

// Show as a strip, beside a followed state under What the twin infers: in a room with no tabs, at once; with tabs, in the tab chosen.
function stripButton(stateId) {
    const button = element('button', { type: 'button', className: 'showInModel stripButton', title: 'Show as a strip', innerHTML: icon(stripIcon) });
    button.setAttribute('aria-label', 'Show as a strip');
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!twin.layout.tabs) showAsStrip(stateId);
        else openTileMenu(button, twin.layout.tabs.map((tab) => ({ label: `Show in ${tab.name}`, checked: tab.items.includes(stateKey(stateId)), run: () => showAsStrip(stateId, tab.name) })));
    });
    return button;
}

// Show in model: the project window brought forward, into the subsystem, the node in view (renderer.mjs, showInModelForTwin).
function showInModelButton(what) {
    const button = element('button', { type: 'button', className: 'showInModel', title: 'Show in model', innerHTML: icon(locateIcon) });
    button.setAttribute('aria-label', 'Show in model');
    button.addEventListener('click', (event) => {
        event.stopPropagation();
        host.askProject('showInModel', what).catch(() => {});
    });
    return button;
}

// The icons the room draws (24-unit paths, filled with the text colour).
const stripIcon = 'M3 5h18v2H3zm0 6h4l3-4 4 8 3-4h4v2h-3l-4 5-4-8-2 3H3z';
const locateIcon = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm8.94 3A8.99 8.99 0 0 0 13 3.06V1h-2v2.06A8.99 8.99 0 0 0 3.06 11H1v2h2.06A8.99 8.99 0 0 0 11 20.94V23h2v-2.06A8.99 8.99 0 0 0 20.94 13H23v-2h-2.06zM12 19a7 7 0 1 1 0-14 7 7 0 0 1 0 14z';
const pinIcon = 'M16 3l5 5-2 1-3 3 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 3-3z';
const moreIcon = 'M5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z';
const checkIcon = 'M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6 11-11-1.4-1.4z';
const icon = (path) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;

// A menu under its button (a strip's options, the title bar's More): items { label, checked, danger, disabled, title, run }, null for a
// divider. One menu is open at a time; it closes on a choice, Escape, a click elsewhere, or the window changing size, and gives the focus
// back to its button.
let openMenu = null;
export function closeTileMenu({ refocus = false } = {}) {
    if (!openMenu) return;
    const { menu, button, cleanup } = openMenu;
    openMenu = null;
    cleanup();
    menu.remove();
    button.setAttribute('aria-expanded', 'false');
    if (refocus && button.isConnected) button.focus();
}

export function openTileMenu(button, items) {
    const reopening = openMenu?.button === button;
    closeTileMenu();
    if (reopening) return;
    const menu = element('div', { className: 'tileMenu' });
    menu.setAttribute('role', 'menu');
    for (const item of items) {
        if (!item) { menu.append(element('hr')); continue; }
        const choice = element('button', { type: 'button', className: item.danger ? 'danger' : '', innerHTML: `${item.checked ? icon(checkIcon) : '<span></span>'}<span></span>` });
        choice.lastChild.textContent = item.label;
        choice.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
        if (item.checked !== undefined) choice.setAttribute('aria-checked', String(item.checked));
        if (item.title) choice.title = item.title;
        choice.disabled = Boolean(item.disabled);
        choice.addEventListener('click', () => { closeTileMenu(); item.run(); });
        menu.append(choice);
    }
    document.body.append(menu);
    const place = button.getBoundingClientRect();
    menu.style.top = `${Math.min(place.bottom + 4, window.innerHeight - menu.offsetHeight - 8)}px`;
    menu.style.left = `${Math.max(8, place.right - menu.offsetWidth)}px`;
    const choices = [...menu.querySelectorAll('button:not(:disabled)')];
    const onKey = (event) => {
        if (event.key === 'Escape') { event.preventDefault(); closeTileMenu({ refocus: true }); return; }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const at = choices.indexOf(document.activeElement);
        choices[(at + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length].focus();
    };
    const onPointer = (event) => { if (!menu.contains(event.target) && event.target !== button) closeTileMenu(); };
    const onResize = () => closeTileMenu();
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('resize', onResize);
    openMenu = { menu, button, cleanup: () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer, true); window.removeEventListener('resize', onResize); } };
    button.setAttribute('aria-expanded', 'true');
    choices[0]?.focus();
}

// The measured signals drawn as strips, told to the twin, whose moves then carry the model's values and the forecast for those only
// (liveTwinHost.mjs, cycleEvent). Said when what is drawn changes, and again at a move until the twin has taken it: the room opens
// before the twin's session is made.
function tellDetailed() {
    if (!twin?.running || !host.api.liveTwin.setDetailed) return;
    const signals = twin.tiles.filter((tile) => tile.element).map((tile) => tile.signal);
    const said = JSON.stringify(signals);
    if (said === twin.detailed) return;
    twin.detailed = said;
    const asked = twin;
    host.api.liveTwin.setDetailed(signals).then((taken) => { if (taken !== true && asked.detailed === said) asked.detailed = null; }).catch(() => { if (asked.detailed === said) asked.detailed = null; });
}

// Moves a tile to where another is: before it, or after it when coming from in front.
export function moveTile(name, ontoName) {
    if (!twin || name === ontoName) return;
    const names = orderedTiles().map((tile) => tile.name);
    const from = names.indexOf(name);
    const to = names.indexOf(ontoName);
    if (from < 0 || to < 0) return;
    names.splice(from, 1);
    names.splice(to, 0, name);
    twin.layout.order = names;
    buildTiles();
    saveLayout();
    renderView();
}

// What the plots show of time at a move: from `start` to `end` in seconds of data, with the unit their axis is read in. The span is the
// room's choice (the Show menu): four times the twin's window by default, so the plots keep what a person is watching at a readable
// scale however long the twin has run; a fixed span; or everything since the first reading. It always runs on to the forecast's end.
function visibleTime(cycle) {
    const first = Number.isFinite(twin.firstTime) ? twin.firstTime : cycle.anchor;
    const ends = [
        ...twin.tiles.map((tile) => cycle.forecast?.[tile.signal]?.at(-1)?.time),
        ...Object.values(twin.sandbox?.series ?? {}).map((series) => series.at(-1)?.time)
    ].filter(Number.isFinite);
    const end = Math.max(cycle.now, ...ends);
    const span = twin.layout.span ?? 'recent';
    const length = span === 'all' ? Infinity : span === 'recent' ? 4 * (cycle.now - cycle.anchor) : span;
    const start = length > 0 && Number.isFinite(length) ? Math.max(first, cycle.now - length) : first;
    const shown = Math.max(end - start, 1);
    // In the unit the room's words give the latest time in ("Following now · 1.5 h", the events' times: src/twinWindow/common.mjs,
    // dataClock), so the axis and the words agree; only a span that is a sliver of the data (a motor's last twenty seconds, five minutes
    // in) is in the unit that reads at its own size.
    const unit = shown >= end / 4
        ? (end < 60 ? { divisor: 1, title: 'seconds' } : end < 3600 ? { divisor: 60, title: 'minutes' } : { divisor: 3600, title: 'hours' })
        : shown < 180 ? { divisor: 1, title: 'seconds' } : shown < 3 * 3600 ? { divisor: 60, title: 'minutes' }
        : shown < 3 * 86400 ? { divisor: 3600, title: 'hours' } : { divisor: 86400, title: 'days' };
    return { start, end, ...unit };
}

// The stretch of the model a move added after the one before it ended (`previousNow`), as its move ran it: kept with the move once made,
// since every drawing of every strip goes through every move held.
function stretchOf(tile, item, previousNow) {
    item.stretches ??= {};
    const kept = item.stretches[tile.signal];
    if (kept && kept.after === previousNow) return kept.rows;
    const rows = (item.window[tile.signal] ?? []).filter((row) => row.time >= previousNow - 1e-9 && row.time <= item.now + 1e-9);
    item.stretches[tile.signal] = { after: previousNow, rows };
    return rows;
}

function drawTile(tile, cycle, past, time = visibleTime(cycle)) {
    if (!tile.element) return;
    $('.tileWaiting', tile.element)?.remove();
    const rows = cycle.window[tile.signal] ?? [];
    const shownAs = displayOf(tile.target?.unit);
    const measured = withOlder(tile.signal, tile.measured, time).filter(([at]) => at <= cycle.now + 1e-9).map(([at, value]) => [at, shownAs.at(value)]);
    const latest = measured.at(-1)?.[1];
    const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
    const value = $('.value', tile.element);
    value.dataset.latest = `${shown(latest)}${unit}`;
    if (!cursorTime) value.textContent = value.dataset.latest;
    const jump = cycle.jumps?.[tile.signal]?.jump;
    const trend = trendOfSignal(cycle, tile.signal);
    const leaning = Boolean(trend) && trend.direction !== 'none';
    const alarm = Boolean(trend?.alarm);
    tile.element.className = tile.element.className.replace(/ ?\b(good|lean|bad)\b/g, '') + ` ${alarm ? 'bad' : leaning || (Number.isFinite(jump) && Math.abs(jump) > tile.tolerance) ? 'lean' : 'good'}`;
    const facts = $('.facts', tile.element);
    facts.replaceChildren();
    const upTo = twin.cycles.filter((item) => item.index <= cycle.index);
    const jumps = upTo.map((item) => item.jumps?.[tile.signal]?.jump).filter(Number.isFinite).slice(-60);
    // The header is one line, so it says only what matters most, in order: the jumps against the most one may be, the drift's state,
    // an estimate's band, and the warning while there is no state to say. Each says the rest in its tooltip; on a narrow strip what
    // comes last shrinks and ends in an ellipsis.
    const within = `${brief(shownAs.by(tile.tolerance))}${unit}`;
    const warnsAt = Number.isFinite(twin.settings.alertAt) && twin.settings.alertAt > 0 ? driftRate(twin, twin.settings.alertAt * tile.tolerance, shownAs, unit) : null;
    const judged = spanText(twin.settings.trendSpan ?? 3600);
    facts.append(element('span', {
        className: 'jumps',
        title: `How far each move set the model right (the latest last). A jump larger than ±${within} leans the strip amber${warnsAt ? `; when the jumps, added up over ${judged}, say the model drifts one way faster than ${warnsAt}, the room warns of a drift` : ''}.`
    }, `jumps`, sparkline(jumps, plotColors.model), `${Number.isFinite(jump) ? brief(shownAs.by(jump)) : '—'} of ±${within}`));
    if (alarm) facts.append(element('span', { className: 'state', textContent: 'drifting past the warning' }));
    else if (leaning) facts.append(element('span', { className: 'state', textContent: `leaning ${trend.direction} the readings` }));
    const honesty = tile.estimated ? bandOf(tile, upTo) : null;
    if (honesty) facts.append(element('span', { className: `state ${honesty.word === 'honest' ? '' : 'lean'}`, textContent: honesty.text, title: honesty.title }));
    if (warnsAt && !alarm && !leaning) facts.append(element('span', { textContent: `warns at ${warnsAt}`, title: `When the jumps, added up over ${judged}, say the model drifts one way faster than ${warnsAt}, the room warns of a drift` }));
    if (!globalThis.Plotly || !drawNow(tile.element)) return;
    // Only what is in the span is drawn (a little before it too, so a line enters from the edge): the plot stays readable, and quick.
    const from = time.start - (time.end - time.start) * 0.02;
    const inSpan = (points) => points.filter((point) => point.time >= from);
    const hours = (points) => points.map((point) => point.time / time.divisor);
    // The model before this move's window, as each earlier move ran it: the stretch each move added after the one before it, joined into
    // one line that jumps straight up or down where a move set it right (each move's stretch starts at the time the one before ended).
    // Up to the move before this one; this move's stretch, from where that one ended to now, is drawn as now. (Drawn whole, this move's
    // window hid the earlier moves' corrections within it, and read as an hour of the model running away to a step at now.)
    const earlier = { x: [], y: [] };
    // The model's line from the twin's record where the window holds no detail of it: before the moves held here, and over a move that
    // came without this strip's detail (sent while it was not drawn, liveTwinHost.mjs, cycleEvent). Asked for once, over all of it.
    const firstHeld = twin.cycles[0]?.anchor ?? Infinity;
    const detailed = (item) => (item.window[tile.signal] ?? []).some((row) => 'simulated' in row);
    let needFrom = twin.letGo && from < firstHeld ? from : Infinity;
    let needTo = twin.letGo && from < firstHeld ? firstHeld : -Infinity;
    for (let index = 0, before = firstHeld; index < twin.cycles.length && twin.cycles[index].index <= cycle.index; before = twin.cycles[index].now, index += 1) {
        const item = twin.cycles[index];
        if (item.now < from || detailed(item)) continue;
        needFrom = Math.min(needFrom, Math.max(from, before));
        needTo = Math.max(needTo, item.now);
    }
    const fromRecord = tile.target && needTo > needFrom ? older(`model:${tile.target.id}`, needFrom, needTo + 1e-9) : [];
    const recorded = (after, upTo) => fromRecord.filter(({ time: at }) => at > after + 1e-9 && at <= upTo + 1e-9 && at >= from);
    if (twin.letGo) for (const { time: at, value } of fromRecord.filter(({ time: at }) => at >= from && at < firstHeld)) { earlier.x.push(at / time.divisor); earlier.y.push(shownAs.at(value)); }
    let previousNow = -Infinity;
    // Where the twin took new values (a refit applied, or a parameter set): the start of the stretch of the first move made with them.
    const changes = [];
    for (const item of twin.cycles) {
        if (item.refit && Number.isFinite(previousNow) && item.index <= cycle.index && previousNow >= from) changes.push(previousNow);
        if (item.index >= cycle.index) break;
        if (item.now < from) {
            previousNow = item.now;
            continue;
        }
        // The first move with new values ran its window again with them, so where its stretch starts the model is where those values
        // put it, not where the old ones had: a different run, not a jump in the temperature. The line breaks there, at the marker,
        // rather than drawing a cliff no system could make.
        if (item.refit && earlier.x.length) { earlier.x.push(null); earlier.y.push(null); }
        const added = detailed(item)
            ? stretchOf(tile, item, previousNow).filter((row) => row.time >= from).map((row) => ({ time: row.time, value: row.simulated }))
            : recorded(Number.isFinite(previousNow) ? previousNow : item.anchor - 1e-9, item.now);
        previousNow = item.now;
        for (const point of added) { earlier.x.push(point.time / time.divisor); earlier.y.push(shownAs.at(point.value)); }
    }
    // This move's stretch joins the line before it as every earlier move's does, straight up or down where it set the model right (the
    // line broken instead where this move is the first with new values), so the right-hand end reads as the rest of the line does.
    const joined = earlier.x.length && earlier.x.at(-1) !== null && !cycle.refit ? [{ time: earlier.x.at(-1) * time.divisor, value: earlier.y.at(-1) }] : [];
    const latestStretch = detailed(cycle)
        ? rows.filter((row) => row.time >= previousNow - 1e-9).map((row) => ({ time: row.time, value: shownAs.at(row.simulated) }))
        : recorded(Number.isFinite(previousNow) ? previousNow - 1e-9 : cycle.anchor - 1e-9, cycle.now).map((point) => ({ time: point.time, value: shownAs.at(point.value) }));
    const window = [...joined, ...inSpan(latestStretch)];
    // The forecast from where the system is: the state set at now toward the latest reading (src/windowSession.mjs), its line starting there.
    const startsAt = cycle.forecastFrom?.[tile.signal]?.applied;
    const forecast = [...(Number.isFinite(startsAt) ? [{ time: cycle.now, value: shownAs.at(startsAt) }] : []), ...(cycle.forecast?.[tile.signal] ?? []).map((point) => ({ time: point.time, value: shownAs.at(point.value) }))];
    const shownMeasured = measured.filter(([at]) => at >= from);
    const band = cycle.estimate?.band?.[tile.signal] ? inSpan(cycle.estimate.band[tile.signal]) : null;
    const sandbox = !past ? (twin.sandbox?.series?.[tile.signal] ?? null)?.map((point) => ({ time: point.time, value: shownAs.at(point.value) })) ?? null : null;
    const traces = [
        ...(band ? [
            { type: 'scatter', mode: 'lines', name: 'Band', x: hours(band), y: band.map((point) => shownAs.at(point.high)), line: { width: 0 }, hoverinfo: 'skip', showlegend: false },
            { type: 'scatter', mode: 'lines', name: 'Band (10–90%)', x: hours(band), y: band.map((point) => shownAs.at(point.low)), line: { width: 0 }, fill: 'tonexty', fillcolor: plotColors.band, hoverinfo: 'skip' }
        ] : []),
        { type: 'scatter', mode: 'markers', name: 'Measured', x: shownMeasured.map(([at]) => at / time.divisor), y: shownMeasured.map(([, value]) => value), marker: { size: 3, color: plotColors.measured } },
        ...(earlier.x.length ? [{ type: 'scatter', mode: 'lines', name: 'Model, as each move ran it', x: earlier.x, y: earlier.y, connectgaps: false, line: { width: 2, color: plotColors.model }, legendgroup: 'model', showlegend: false }] : []),
        { type: 'scatter', mode: 'lines', name: 'Model', x: hours(window), y: window.map((point) => point.value), line: { width: 2, color: plotColors.model }, legendgroup: 'model' },
        { type: 'scatter', mode: 'lines', name: 'Forecast', x: hours(forecast), y: forecast.map((point) => point.value), line: { width: 2, dash: 'dash', color: plotColors.model } },
        ...(sandbox ? [{ type: 'scatter', mode: 'lines', name: 'Tried', x: hours(sandbox), y: sandbox.map((point) => point.value), line: { width: 2, dash: 'dot', color: plotColors.input } }] : [])
    ];
    // What the pointer line reads at a time: the measured readings drawn, else the model.
    tile.drawn = { readings: shownMeasured, unit, model: [...earlier.x.map((x, index) => [x, earlier.y[index]]).filter(([x]) => x !== null).map(([x, y]) => [x * time.divisor, y]), ...window.map((point) => [point.time, point.value])] };
    globalThis.Plotly.react($('.plot', tile.element), traces, plotLayout({
        margin: stripMargin, showlegend: false, hovermode: false,
        xaxis: { gridcolor: plotColors.grid, zeroline: false, showticklabels: false, range: [time.start / time.divisor, time.end / time.divisor], fixedrange: true },
        yaxis: { gridcolor: plotColors.grid, zeroline: false, nticks: 4, fixedrange: true, title: { text: shownAs.unit, standoff: 4, font: { size: 10 } } },
        shapes: [
            { type: 'rect', xref: 'x', yref: 'paper', x0: Math.max(cycle.anchor, time.start) / time.divisor, x1: cycle.now / time.divisor, y0: 0, y1: 1, fillcolor: plotColors.window, line: { width: 0 }, layer: 'below' },
            ...changes.map((at) => ({ type: 'line', xref: 'x', yref: 'paper', x0: at / time.divisor, x1: at / time.divisor, y0: 0, y1: 1, line: { color: '#42c9bc', width: 1, dash: 'dot' } }))
        ],
        annotations: changes.map((at) => ({ x: at / time.divisor, y: 1, xref: 'x', yref: 'paper', text: 'new values', showarrow: false, xanchor: 'left', yanchor: 'top', xshift: 3, font: { size: 10, color: '#42c9bc' } }))
    }), { displayModeBar: false, responsive: true });
    tile.changes = changes;
}

// A followed state's strip: the model's line as the twin infers it (from the twin's record before what the window holds), the move's
// forecast after now, dashed; no readings and no jumps, since no sensor measures it.
function drawStateTile(tile, cycle, time) {
    if (!tile.element) return;
    const entry = twin.inferred.get(tile.stateId);
    const shownAs = displayOf(tile.target?.unit);
    const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
    const history = entry ? [...entry.history].filter(([at]) => at <= cycle.now + 1e-9).sort((a, b) => a[0] - b[0]) : [];
    const waiting = $('.tileWaiting', tile.element);
    if (!history.length) {
        if (waiting) waiting.textContent = entry || twin.cycles.length < 2 ? 'Waiting for the twin\'s next move.' : 'Not followed: follow it under What the twin infers to draw it.';
        return;
    }
    waiting?.remove();
    const latest = history.at(-1)[1];
    const value = $('.value', tile.element);
    value.dataset.latest = `${shown(shownAs.at(latest))}${unit}`;
    if (!cursorTime) value.textContent = value.dataset.latest;
    const spread = [...(entry.spreads ?? [])].filter(([at]) => at <= cycle.now + 1e-9).at(-1)?.[1];
    $('.facts', tile.element).replaceChildren(element('span', Number.isFinite(spread) && spread > 0
        ? { textContent: `estimated, ±${brief(shownAs.by(spread))}${unit}`, title: 'The estimator\'s spread of it at the move, one standard deviation' }
        : { textContent: 'carried by the model', title: 'No sensor measures it: this is the model\'s value, set right only through the states it is coupled to' }));
    if (!globalThis.Plotly || !drawNow(tile.element)) return;
    const from = time.start - (time.end - time.start) * 0.02;
    const model = [];
    if (from < history[0][0]) for (const { time: at, value: held } of older(`model:${tile.stateId}`, from, history[0][0])) model.push([at, shownAs.at(held)]);
    for (const [at, held] of history) if (at >= from) model.push([at, shownAs.at(held)]);
    const forecast = (cycle.inferred?.[tile.stateId] ?? []).filter((point) => point.time >= cycle.now - 1e-9).map((point) => [point.time, shownAs.at(point.value)]);
    // What was tried in the sandbox, while following now: its engine reports the followed states too (src/windowSession.mjs, Sandbox).
    const tried = twin.view === null ? (twin.sandbox?.series?.[tile.name] ?? []).map((point) => [point.time, shownAs.at(point.value)]) : [];
    tile.drawn = { readings: [], unit, model };
    globalThis.Plotly.react($('.plot', tile.element), [
        { type: 'scatter', mode: 'lines', name: 'Model', x: model.map(([at]) => at / time.divisor), y: model.map(([, held]) => held), line: { width: 2, color: plotColors.model } },
        { type: 'scatter', mode: 'lines', name: 'Forecast', x: forecast.map(([at]) => at / time.divisor), y: forecast.map(([, held]) => held), line: { width: 2, dash: 'dash', color: plotColors.model } },
        ...(tried.length ? [{ type: 'scatter', mode: 'lines', name: 'Tried', x: tried.map(([at]) => at / time.divisor), y: tried.map(([, held]) => held), line: { width: 2, dash: 'dot', color: plotColors.input } }] : [])
    ], plotLayout({
        margin: stripMargin, showlegend: false, hovermode: false,
        xaxis: { gridcolor: plotColors.grid, zeroline: false, showticklabels: false, range: [time.start / time.divisor, time.end / time.divisor], fixedrange: true },
        yaxis: { gridcolor: plotColors.grid, zeroline: false, nticks: 4, fixedrange: true, title: { text: shownAs.unit, standoff: 4, font: { size: 10 } } },
        shapes: [{ type: 'rect', xref: 'x', yref: 'paper', x0: Math.max(cycle.anchor, time.start) / time.divisor, x1: cycle.now / time.divisor, y0: 0, y1: 1, fillcolor: plotColors.window, line: { width: 0 }, layer: 'below' }]
    }), { displayModeBar: false, responsive: true });
}

// An input as the room names it (its parameter's label, not the identifier the readings carry), and its unit.
const inputName = (signal) => twin?.inputs.find((input) => input.signal === signal)?.target?.label?.replace(/^Shared · /, '') ?? signal;
const inputUnit = (signal) => {
    const unit = twin?.inputs.find((input) => input.signal === signal)?.target?.unit;
    return unit ? ` ${unit}` : '';
};

function markMoreBelow() {
    const scroll = $('#trendScroll');
    scroll.classList.toggle('moreBelow', scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 2);
}

// Every plot in the column has the same margins, so their time axes line up to the pixel: a time is in the same place in every strip.
const stripMargin = { l: 64, r: 14, t: 6, b: 6 };

// The column's one time axis, at its foot.
function drawAxis(time) {
    if (!globalThis.Plotly) return;
    // As wide as the strips: they run under the scrollbar where it takes no room (drawn over them, as macOS does), and stop short of it
    // where it does, so the axis keeps clear only what the scrollbar takes.
    const scroll = $('#tiles').closest('.trendScroll');
    if (scroll) $('#timeAxis').style.marginRight = `${scroll.offsetWidth - scroll.clientWidth}px`;
    globalThis.Plotly.react($('#timeAxis'), [{ type: 'scatter', mode: 'lines', x: [time.start / time.divisor, time.end / time.divisor], y: [0, 0], line: { width: 0 }, hoverinfo: 'skip' }], plotLayout({
        margin: { ...stripMargin, t: 0, b: 30 }, showlegend: false, hovermode: false,
        xaxis: { gridcolor: plotColors.grid, zeroline: false, showgrid: false, range: [time.start / time.divisor, time.end / time.divisor], title: { text: time.title, standoff: 4, font: { size: 11 } }, fixedrange: true },
        yaxis: { visible: false, fixedrange: true }
    }), { displayModeBar: false, responsive: true, staticPlot: true });
    twin.shownTime = time;
}

// ---- The line through the column at the pointer ----------------------------------------------------------------------------------
// Pointed at, a time is marked through every strip, each strip's value at that time is shown in its header, and the time beneath.
let cursorTime = null;
const valueAtTime = (points, at) => {
    let found = null;
    for (const [time, value] of points) {
        if (time > at + 1e-9) break;
        found = value;
    }
    return found;
};
function showCursor(event) {
    const time = twin?.shownTime;
    const plot = event.target.closest?.('.plot');
    if (!time || !plot) { hideCursor(); return; }
    const box = plot.getBoundingClientRect();
    const fraction = (event.clientX - box.left - stripMargin.l) / (box.width - stripMargin.l - stripMargin.r);
    if (!(fraction >= 0 && fraction <= 1)) { hideCursor(); return; }
    cursorTime = time.start + fraction * (time.end - time.start);
    const column = $('#trendColumn').getBoundingClientRect();
    const line = $('#trendCursor');
    line.hidden = false;
    // From the top of the strips (under the column's header, however tall it wraps) to the axis.
    line.style.top = `${$('#trendScroll').offsetTop}px`;
    $('#trendColumn').classList.add('pointing');
    line.style.left = `${event.clientX - column.left}px`;
    $('#trendCursorTime').textContent = dataTime(cursorTime);
    for (const tile of [...twin.tiles, ...stateTiles()]) {
        if (!tile.element || !tile.drawn) continue;
        const read = valueAtTime(tile.drawn.readings, cursorTime) ?? valueAtTime(tile.drawn.model, cursorTime);
        $('.value', tile.element).textContent = read === null ? '—' : `${shown(read)}${tile.drawn.unit}`;
    }
    for (const input of twin.inputs) {
        if (!input.element || !input.drawn) continue;
        const read = valueAtTime(input.drawn.readings, cursorTime);
        $('.latest', input.element).textContent = read === null ? '—' : `${shown(read)}${input.drawn.unit}`;
    }
}
function hideCursor() {
    if (cursorTime === null && $('#trendCursor').hidden) return;
    cursorTime = null;
    $('#trendCursor').hidden = true;
    $('#trendColumn').classList.remove('pointing');
    for (const tile of twin?.tiles ?? []) if (tile.element) $('.value', tile.element).textContent = $('.value', tile.element).dataset.latest ?? '—';
    for (const input of twin?.inputs ?? []) if (input.element) $('.latest', input.element).textContent = $('.latest', input.element).dataset.latest ?? '—';
}

// ---- Inputs and what the twin infers ---------------------------------------------------------------------------------------------
function renderInputs() {
    for (const input of twin.inputs) input.element = null;
    if (twin.tab === 'overview') return;
    if (!twin.inputs.length) {
        $('#inputRows').replaceChildren(element('p', { className: 'empty', textContent: 'No input is mapped: the model runs on its own parameter values.' }));
        return;
    }
    $('#inputRows').replaceChildren(...twin.inputs.filter((input) => inColumn(twin.run.nameOf(input.signal))).map((input) => {
        const row = element('div', { className: 'inputRow' },
            element('header', {}, swatch(input.target), element('strong', { textContent: input.target?.label.replace(/^Shared · /, '') ?? input.signal }), element('small', { className: 'inputKind', textContent: 'input' }), element('span', { className: 'latest', textContent: '—' })),
            element('div', { className: 'plot' }));
        row.dataset.signal = input.signal;
        if (input.target) {
            row.dataset.glow = `parameter:${input.target.id}`;
            row.querySelector('header').append(showInModelButton({ parameterId: input.target.id }));
        }
        input.element = row;
        watchView(row);
        return row;
    }));
}

function drawInputs(cycle, time = visibleTime(cycle)) {
    for (const input of twin.inputs) {
        if (!input.element) continue;
        const shownAs = displayOf(input.target?.unit);
        const readings = withOlder(input.signal, input.readings, time).filter(([at]) => at <= cycle.now + 1e-9).map(([at, value]) => [at, shownAs.at(value)]);
        const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
        $('.latest', input.element).dataset.latest = readings.length ? `${shown(readings.at(-1)[1])}${unit}` : 'nothing received yet';
        if (!cursorTime) $('.latest', input.element).textContent = $('.latest', input.element).dataset.latest;
        input.drawn = { readings, unit };
        // What was tried in the sandbox (while following now): the value it started from, each change and when, held to where it has run.
        const sandbox = twin.view === null ? twin.sandbox : null;
        const tried = sandbox ? triedInput(sandbox, input.signal).map(([at, value]) => [at, shownAs.at(value)]) : [];
        // What the forecast assumed of it past now (src/inputForecast.mjs), drawn dotted to the horizon, and said beside its name.
        const projection = cycle.projections?.[input.signal] ?? null;
        const assumed = projection && readings.length ? projectedInput(projection, cycle, readings.at(-1)[1], shownAs) : [];
        const kind = $('.inputKind', input.element);
        kind.textContent = projection && projection.choice !== 'hold' ? `input · ahead: ${forecastLabels[projection.using].toLowerCase()}${projection.choice === 'automatic' ? ' (automatic)' : ''}` : 'input';
        // Followed past its limits (a controller asking for more than the input can give, or a state that is no controller's output):
        // said on the strip, not only in its tooltip.
        if (projection?.held) kind.textContent += `, held at its limits for ${Math.max(1, Math.round(100 * projection.held.share))}% of it`;
        kind.classList.toggle('held', Boolean(projection?.held));
        kind.title = projection?.reason ?? '';
        if (!globalThis.Plotly || !readings.length || !drawNow(input.element)) continue;
        // Within the span, the value held from before it starting at its edge, and the last value held up to now, so a step is drawn
        // to the present.
        const before = readings.filter(([at]) => at < time.start).at(-1);
        const within = [...(before ? [[time.start, before[1]]] : []), ...readings.filter(([at]) => at >= time.start)];
        const x = [...within.map(([at]) => at / time.divisor), cycle.now / time.divisor];
        const y = [...within.map(([, value]) => value), within.at(-1)[1]];
        const low = Math.min(...y, ...tried.map(([, value]) => value), ...assumed.map(([, value]) => value));
        const high = Math.max(...y, ...tried.map(([, value]) => value), ...assumed.map(([, value]) => value));
        const pad = (high - low || Math.abs(high) || 1) * 0.15;
        const traces = [{ type: 'scatter', mode: 'lines', name: 'Received', x, y, line: { shape: 'hv', width: 1.5, color: plotColors.input } }];
        if (assumed.length > 1) traces.push({ type: 'scatter', mode: 'lines', name: 'Assumed', x: assumed.map(([at]) => at / time.divisor), y: assumed.map(([, value]) => value), line: { shape: 'hv', width: 1.5, dash: 'dot', color: plotColors.inputAssumed } });
        if (tried.length > 1) traces.push({ type: 'scatter', mode: 'lines', name: 'Tried', x: tried.map(([at]) => at / time.divisor), y: tried.map(([, value]) => value), line: { shape: 'hv', width: 2, dash: 'dot', color: plotColors.tried } });
        globalThis.Plotly.react($('.plot', input.element), traces,
            plotLayout({
                margin: stripMargin, showlegend: false, hovermode: false, font: { color: plotColors.label, size: 10 },
                xaxis: { gridcolor: plotColors.grid, zeroline: false, showticklabels: false, range: [time.start / time.divisor, time.end / time.divisor], fixedrange: true },
                yaxis: { gridcolor: plotColors.grid, zeroline: false, fixedrange: true, range: [low - pad, high + pad], tickvals: low === high ? [low] : [low, high], ticktext: (low === high ? [low] : [low, high]).map((value) => `${shown(value)}${unit}`) }
            }), { displayModeBar: false, responsive: true });
    }
}

// What the forecast assumed of an input past now: [[time, value]] from its last value at now, each projected sample, held to the
// horizon (the last value held, for Hold).
function projectedInput(projection, cycle, last, shownAs) {
    const end = cycle.forecast ? Math.max(cycle.now, ...Object.values(cycle.forecast).map((series) => series.at(-1)?.time ?? cycle.now)) : cycle.now;
    const points = [[cycle.now, last], ...projection.samples.map((sample) => [sample.time, shownAs.at(sample.value)])];
    return end > cycle.now ? [...points, [end, points.at(-1)[1]]] : [];
}

// An input as the sandbox has it: [[time, value]] from its start, each change tried, and the last held to where it has run; empty when
// the sandbox has not run, or knows nothing of the input.
function triedInput(sandbox, signal) {
    const reached = sandbox.startedAt + sandbox.ranFor;
    const start = sandbox.startInputs?.[signal];
    const steps = sandbox.tried.filter((step) => step.signal === signal).map((step) => [step.time, step.value]);
    if (!(reached > sandbox.startedAt) || (!Number.isFinite(start) && !steps.length)) return [];
    const points = [...(Number.isFinite(start) ? [[sandbox.startedAt, start]] : []), ...steps];
    return [...points, [reached, points.at(-1)[1]]];
}

function parameterInfo(parameterId) {
    const found = twin.outline.tunable.find((candidate) => candidate.parameterId === parameterId) ?? twin.outline.shared.find((candidate) => candidate.id === parameterId);
    return { name: found?.name ?? `Parameter ${parameterId}`, unit: found?.unit ?? '' };
}

// A state followed only now: its past, a point a move, from the moves the session holds (liveTwinHost.mjs, setFollow), before what the
// moves have drawn of it. It is listed from its next move on.
export function addPast(past) {
    if (!twin) return;
    const candidates = host.candidates();
    for (const [key, points] of Object.entries(past)) {
        const stateId = Number(key);
        if (!twin.inferred.has(stateId)) twin.inferred.set(stateId, { history: new Map(), spreads: new Map() });
        const entry = twin.inferred.get(stateId);
        entry.target ??= candidates.find((candidate) => candidate.kind === 'state' && candidate.id === stateId);
        const first = Math.min(...entry.history.keys());
        for (const { time, value } of points) if (time < first - 1e-9 && Number.isFinite(value)) entry.history.set(time, value);
    }
}

function collectInferred(cycle) {
    const candidates = host.candidates();
    for (const [key, series] of Object.entries(cycle.inferred ?? {})) {
        const stateId = Number(key);
        if (!twin.inferred.has(stateId)) twin.inferred.set(stateId, { history: new Map(), spreads: new Map() });
        const entry = twin.inferred.get(stateId);
        entry.target = candidates.find((candidate) => candidate.kind === 'state' && candidate.id === stateId) ?? entry.target;
        entry.lastSeen = cycle.index;
        // Each move's stretch after the one before ended, as the model line is drawn: a later move's run of its window, from its own
        // start, written over the earlier ones' made a comb of the starts of every run.
        const after = entry.until ?? -Infinity;
        for (const point of series) if (point.time > after + 1e-9 && point.time <= cycle.now + 1e-9) entry.history.set(point.time, point.value);
        entry.history.set(cycle.now, valueAt(series, cycle.now));
        entry.until = Math.max(after, cycle.now);
        const spread = cycle.estimate?.states?.find((candidate) => candidate.stateId === stateId)?.spread;
        if (Number.isFinite(spread)) entry.spreads.set(cycle.now, spread);
    }
    for (const parameter of cycle.estimate?.parameters ?? []) {
        if (!twin.tracked.has(parameter.parameterId)) twin.tracked.set(parameter.parameterId, { ...parameterInfo(parameter.parameterId), history: new Map(), spreads: new Map() });
        const entry = twin.tracked.get(parameter.parameterId);
        entry.history.set(cycle.anchor, parameter.mean);
        entry.spreads.set(cycle.anchor, parameter.spread);
        entry.lastSeen = cycle.index;
    }
}

// At most `count` points, evenly through the series, its last kept.
const everyFew = (points, count) => (points.length <= count ? points : Array.from({ length: count }, (_, index) => points[Math.round((index * (points.length - 1)) / (count - 1))]));

function drawInferred(cycle) {
    const upTo = (map) => [...map].filter(([time]) => time <= cycle.now + 1e-9).sort((a, b) => a[0] - b[0]);
    // Each row is kept and filled again in place, and only while it is in view: one out of view is filled when it comes into view.
    twin.inferredRows ??= new Map();
    const row = ({ key, name, kind, unit, history, spreads, target = null }) => {
        let made = twin.inferredRows.get(key);
        if (!made) {
            made = element('div', { className: 'inferredRow' });
            made.setAttribute('role', 'row');
            twin.inferredRows.set(key, made);
            watchView(made);
        }
        made.dataset.glow = key.startsWith('s') ? `state:${key.slice(1)}` : `parameter:${key.slice(1)}`;
        if (!history.size || [...history.keys()].every((time) => time > cycle.now + 1e-9)) return null;
        if (!drawNow(made)) return made;
        const shownAs = displayOf(unit);
        const raw = upTo(history);
        const points = raw.map(([time, value]) => [time, shownAs.at(value)]);
        if (!points.length) return null;
        const latest = points.at(-1)[1];
        const spread = upTo(spreads).at(-1)?.[1];
        // Judged in the model's own units, since half a percent of a temperature in °C is not half a percent of it in kelvin.
        // Over the twin's own time scale, its window: an hour for a tank, five seconds for a motor.
        const span = Number(twin.settings.window) > 0 ? Number(twin.settings.window) : 3600;
        // The sparkline shows the last dozen windows, and the word says where its right-hand end is going, over the last three: an
        // hour's movement alone hides a day's fall outdoors.
        const shownHistory = raw.filter(([time]) => time >= raw.at(-1)[0] - 12 * span - 1e-9);
        const step = stepOf(raw, span);
        const stepUnit = shownAs.unit ? ` ${shownAs.unit}` : '';
        const trend = step
            ? { word: `${step.change < 0 ? 'dropped' : 'rose'} ${ago(raw.at(-1)[0] - step.time, span)}`, kind: step.change < 0 ? 'falling' : 'rising', said: `from ${readable(shownAs.at(step.from))}${stepUnit} to ${readable(shownAs.at(step.to))}${stepUnit}` }
            : trendOf(shownHistory, 3 * span);
        const units = shownAs.unit ? ` ${shownAs.unit}` : '';
        const number = element('div', { className: 'number', textContent: `${readable(latest)}${units}` });
        if (Number.isFinite(spread) && spread > 0) number.append(element('small', { textContent: ` ±${brief(spread)}` }));
        made.replaceChildren(
            element('div', {}, element('strong', {}, swatch(target), name, key.startsWith('s') ? showInModelButton({ stateId: Number(key.slice(1)) }) : null, key.startsWith('s') ? stripButton(Number(key.slice(1))) : null), element('small', { textContent: kind })),
            number,
            element('span', { className: `trend ${trend.kind}`, textContent: trend.word, title: trend.said ?? (Number.isFinite(trend.change) ? `${trend.change > 0 ? '+' : ''}${shown(shownAs.by(trend.change))}${units} over the last ${dataClock(trend.span)}` : '') }),
            // Drawn at least four times the least movement the word counts (in the model's units; °C and K differ by an offset only), so a
            // slab that warmed a tenth of a degree, "steady", does not bend across the whole line.
            sparkline(everyFew(shownHistory, 120).map(([, value]) => shownAs.at(value)), undefined, { minSpan: 4 * trendFloor(shownHistory) }));
        return made;
    };
    const rows = [
        ...[...twin.tracked].map(([parameterId, entry]) => row({ ...entry, key: `p${parameterId}`, kind: 'a parameter, tracked' })),
        ...[...twin.inferred].filter(([stateId, entry]) => (entry.lastSeen === twin.cycles.at(-1)?.index || cycle !== twin.cycles.at(-1)) && !drawnAsStrip(stateId))
            .map(([stateId, entry]) => row({ ...entry, key: `s${stateId}`, name: entry.target?.label ?? 'A state', kind: entry.spreads.size ? 'estimated' : 'carried by the model', unit: entry.target?.unit ?? '' }))
    ].filter(Boolean);
    const list = $('#inferredRows');
    const wanted = rows.length ? rows : [twin.inferredEmpty ??= element('p', { className: 'empty', textContent: 'Every state is measured: there is nothing left to infer.' })];
    // Put in order only when what is listed changed: moving a row makes the browser lay the list out again.
    if (wanted.length !== list.children.length || wanted.some((made, index) => list.children[index] !== made)) list.replaceChildren(...wanted);
}

// ---- Time: following now, or a move scrubbed back to ------------------------------------------------------------------------------
function renderView() {
    if (viewTimer !== null) {
        clearTimeout(viewTimer);
        viewTimer = null;
    }
    if (!twin?.cycles.length) return;
    const started = performance.now();
    const following = twin.view === null;
    const cycle = following ? twin.cycles.at(-1) : twin.cycles[twin.view];
    const behind = twin.cycles.length - 1 - twin.cycles.indexOf(cycle);
    $('#timeScrub').max = String(twin.cycles.length - 1);
    $('#timeScrub').value = String(following ? twin.cycles.length - 1 : twin.view);
    $('#timeLabel').textContent = following ? `Following now · ${dataClock(cycle.now)}` : `${dataTime(cycle.now)} · ${plural(behind, 'move')} ago`;
    $('#tiles').classList.toggle('past', !following);
    const time = visibleTime(cycle);
    const overview = twin.tab === 'overview';
    measureUnseen();
    countTabs(twin.cycles.at(-1));
    if (overview) drawOverview(cycle);
    for (const tile of twin.tiles) drawTile(tile, cycle, !following, time);
    for (const tile of stateTiles()) drawStateTile(tile, cycle, time);
    drawInputs(cycle, time);
    // The axis and the time bar are hidden on the Overview: drawn when a tab is opened, not at every move meanwhile.
    if (!overview) drawAxis(time);
    // The legend names what is drawn: the band only while a signal is estimated, what was tried only in a sandbox.
    $('#legendBand').hidden = !twin.tiles.some((tile) => tile.estimated);
    // What the band takes in, said where it is named: the inputs' uncertainty is on for every twin with an estimator unless turned off.
    $('#legendBand').title = twin.settings?.estimator?.inputUncertainty === false
        ? 'The estimator\'s members, 10th to 90th percentile: the model\'s and the readings\' uncertainty. The inputs\' uncertainty is left out (the engineer\'s view turns it on).'
        : 'The estimator\'s members, 10th to 90th percentile: the model\'s and the readings\' uncertainty, and, ahead of now, the inputs\' too, how far their forecasts have been off (on unless the engineer\'s view turns it off).';
    $('#legendBand').lastChild.textContent = twin.settings?.estimator?.inputUncertainty === false ? 'Band (10–90%)' : 'Band (10–90%, with inputs)';
    $('#legendTried').hidden = !twin.sandbox || !following;
    drawInferred(cycle);
    if (!overview) drawTimeBar(cycle, time);
    askOlder();
    lastDrawn = { at: performance.now(), took: performance.now() - started };
}

// ---- The time bar (docs/proposals/twinFollowedStates.md, "The time bar") -----------------------------------------------------------
// The bar is the record, from the first reading to the end of the latest forecast; on it, the stretch the strips show, a handle at each
// end. The end goes from move to move (looking back, as the slider of moves did); the start says how much of the past is shown (as the
// menu of lengths did), and is kept with the layout when a drag ends. Following now is on while the end is at the latest move.
function setSpan(span, { save = true } = {}) {
    if (span === 'recent') delete twin.layout.span;
    else twin.layout.span = span;
    const offered = [...$('#timeSpan').options].some((option) => option.value === String(span));
    $('#timeSpan').value = offered ? String(span) : 'recent';
    if (save) saveLayout();
    renderView();
}
function viewTo(index) {
    const last = twin.cycles.length - 1;
    twin.view = index >= last ? null : Math.max(0, index);
    renderView();
}
// The record's extent, and where a time is on the bar, from 0 to 1.
function recordExtent() {
    const first = Number.isFinite(twin.firstTime) ? twin.firstTime : twin.cycles[0]?.anchor ?? 0;
    const latest = twin.cycles.at(-1);
    const forecastEnd = latest ? Math.max(latest.now, ...Object.values(latest.forecast ?? {}).map((series) => series.at(-1)?.time ?? latest.now)) : first;
    const end = Math.max(forecastEnd, ...Object.values(twin.sandbox?.series ?? {}).map((series) => series.at(-1)?.time ?? 0));
    return { first, end: end > first ? end : first + 1 };
}
// The bar (docs/proposals/twinFollowedStates.md, "The time bar") is as wide as the plots, and its now is where theirs is: right of now the
// forecast at the plots' own scale, so that while following now the bar's now and forecast are under the plots'; left of now the record
// up to now, squeezed into what is left, with the stretch shown on it. Where the stretch shown would be a sliver of the bar (a motor's
// twenty seconds in a day of data), the part left of now reaches back only so far that the stretch shown is a fortieth of the bar, and
// to the part looked at, and how much lies before it is said. Everything shows the record whole. Held still while a handle is dragged (`heldBar`), so that the bar does
// not change its scale under the pointer. `pos(time)` is where a time is on the bar, from 0 to 1; `timeAt(x)` the time there.
const zoomAbove = 40;
let heldBar = null;
function barScale(cycle, time) {
    if (heldBar) return heldBar;
    const whole = recordExtent();
    const present = twin.cycles.at(-1).now;
    const ahead = Math.max(0, time.end - cycle.now);
    const split = time.end > time.start ? Math.min(1, Math.max(0, (cycle.now - time.start) / (time.end - time.start))) : 1;
    const shown = Math.max(1e-9, cycle.now - time.start);
    const reach = (twin.layout.span ?? 'recent') === 'all' ? whole.first : Math.min(present - zoomAbove * split * shown, time.start - shown);
    const first = Math.max(whole.first, reach);
    const past = Math.max(1e-9, present - first);
    const pos = (at) => (at <= present ? split * Math.max(0, (at - first) / past) : ahead > 0 ? Math.min(1, split + (1 - split) * ((at - present) / ahead)) : 1);
    const timeAt = (x) => (x <= split || !(ahead > 0) ? first + (split > 0 ? Math.min(1, x / split) : 0) * past : present + ((x - split) / (1 - split)) * ahead);
    return { pos, timeAt, split, first, present, whole, zoomed: first > whole.first + 1e-9 };
}
// The bar from the plots' left edge to their right: the axis above is drawn as the plots are, so its plot area is theirs. Measured in
// layout pixels (offsetLeft), which the interface's own zoom does not change.
function alignToPlots() {
    const axis = $('#timeAxis');
    const size = axis?._fullLayout?._size;
    if (!size) return;
    const pageLeft = (element) => {
        let x = 0;
        for (let at = element; at; at = at.offsetParent) x += at.offsetLeft;
        return x;
    };
    const tier = $('#timeBarTier');
    tier.style.setProperty('--plot-left', `${pageLeft(axis) + size.l - pageLeft(tier)}px`);
    tier.style.setProperty('--plot-width', `${size.w}px`);
}
// The stretches when the twin leaned or was past the warning, so that there is something to aim for; before the first move held,
// readings with no moves, fainter. Placed on the bar by its scale.
function drawMarks(container, scale) {
    const marks = [];
    if (twin.cycles[0].anchor > scale.whole.first) marks.push({ from: scale.whole.first, to: twin.cycles[0].anchor, kind: 'unmoved' });
    for (const [index, item] of twin.cycles.entries()) {
        const drift = driftOf(item.trend);
        if (drift === 'good') continue;
        const to = twin.cycles[index + 1]?.now ?? item.now;
        const last = marks.at(-1);
        if (last?.kind === drift && Math.abs(last.to - (twin.cycles[index - 1]?.now ?? -Infinity)) < 1e-9) last.to = to;
        else marks.push({ from: twin.cycles[index - 1]?.now ?? item.anchor, to, kind: drift });
    }
    container.replaceChildren(...marks.filter((mark) => mark.to > scale.first).map((mark) => {
        const made = element('i', { className: mark.kind });
        made.style.left = `${100 * scale.pos(mark.from)}%`;
        made.style.width = `${100 * (scale.pos(mark.to) - scale.pos(mark.from))}%`;
        return made;
    }));
}
function drawTimeBar(cycle, time) {
    if (!twin.cycles.length) return;
    alignToPlots();
    const scale = barScale(cycle, time);
    twin.bar = scale;
    const at = (time_) => `${100 * scale.pos(time_)}%`;
    const latest = twin.cycles.at(-1);
    $('#timeBarNow').style.left = `${100 * scale.split}%`;
    $('#timeBarFill').style.width = `${100 * scale.split}%`;
    $('#timeBarForecast').style.left = `${100 * scale.split}%`;
    $('#timeBarForecast').style.width = `${100 * (1 - scale.split)}%`;
    $('#timeBarShown').style.left = at(time.start);
    $('#timeBarShown').style.width = `${100 * Math.max(0, scale.pos(time.end) - scale.pos(time.start))}%`;
    $('#timeBarStart').style.left = at(time.start);
    $('#timeBarEnd').style.left = at(time.end);
    $('#timeBarStart span').textContent = dataTime(time.start);
    $('#timeBarEnd span').textContent = dataTime(cycle.now);
    $('#timeBarStart').setAttribute('aria-valuetext', `from ${dataTime(time.start)}`);
    $('#timeBarEnd').setAttribute('aria-valuetext', twin.view === null ? `now, ${dataTime(cycle.now)}` : `${dataTime(cycle.now)}, ${plural(twin.cycles.length - 1 - twin.view, 'move')} ago`);
    // As the project window's results bar: the time looked at, what is shown and the record, and the badge.
    const behind = twin.cycles.length - 1 - twin.cycles.indexOf(cycle);
    $('#timeBarTime').textContent = dataClock(cycle.now);
    const before = scale.first - scale.whole.first;
    const record = `record ${formatSpan(Math.max(0, latest.now - scale.whole.first))}`;
    $('#timeBarExtent').textContent = `${formatSpan(Math.max(0, cycle.now - time.start))} shown · ${scale.zoomed ? `${formatSpan(before)} before` : record}`;
    $('#timeBarExtent').title = scale.zoomed ? `The bar shows the last ${formatSpan(scale.present - scale.first)} of the ${record}: Everything shows it whole.` : '';
    $('#timeBarTrack').classList.toggle('before', scale.zoomed);
    $('#timeBarMode b').textContent = twin.view === null ? 'Live' : 'Looking back';
    $('#timeBarSaid').textContent = twin.view === null ? (twin.running ? 'Following now' : 'The latest move') : `${plural(behind, 'move')} ago`;
    $('#timeBarMode').classList.toggle('back', twin.view !== null);
    $('#timeBarMode').title = twin.view === null ? '' : 'Click the forecast on the bar, or press End on it, to follow now again';
    const span = twin.layout.span ?? 'recent';
    for (const button of document.querySelectorAll('.timeBarLengths button')) button.setAttribute('aria-pressed', String(button.dataset.span === String(span)));
    drawMarks($('#timeBarMarks'), scale);
}
// The move nearest a time, by its now.
function moveNearest(time) {
    let best = 0;
    twin.cycles.forEach((item, index) => { if (Math.abs(item.now - time) < Math.abs(twin.cycles[best].now - time)) best = index; });
    return best;
}
const viewed = () => (twin.view === null ? twin.cycles.at(-1) : twin.cycles[twin.view]);
function initTimeBar() {
    const track = $('#timeBarTrack');
    // On the bar as it is drawn (barScale): the record squeezed left of now, the forecast at the plots' scale right of it.
    const timeAt = (event) => {
        const box = track.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
        const scale = heldBar ?? twin.bar;
        if (scale) return scale.timeAt(x);
        const extent = recordExtent();
        return extent.first + x * (extent.end - extent.first);
    };
    // The start: how much of the past, up to the move looked at (to the first reading, Everything). On a bar showing part of the record,
    // its left end is not the first reading: the stretch grows to it, and the bar with it once let go of.
    const startTo = (time, save) => {
        const cycle = viewed();
        const scale = heldBar ?? twin.bar;
        if (!Number.isFinite(time) || (scale && !scale.zoomed && time <= scale.first + (scale.present - scale.first) * 0.005)) setSpan('all', { save });
        else setSpan(Math.max(twin.settings.stride ?? 1, Math.round(cycle.now - time)), { save });
    };
    const drag = (handle, onMove) => handle.addEventListener('pointerdown', (event) => {
        if (!twin?.cycles.length) return;
        event.preventDefault();
        event.stopPropagation();
        handle.setPointerCapture(event.pointerId);
        heldBar = twin.bar ?? null;
        const begin = { x: event.clientX, time: timeAt(event), view: twin.view ?? twin.cycles.length - 1 };
        const move = (moved) => onMove(moved, begin, false);
        const end = (ended) => {
            handle.removeEventListener('pointermove', move);
            onMove(ended, begin, true);
            // Let go of: the bar takes the scale of what is now shown.
            heldBar = null;
            renderView();
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end, { once: true });
        handle.addEventListener('pointercancel', end, { once: true });
    });
    drag($('#timeBarStart'), (event, _begin, done) => startTo(timeAt(event), done));
    drag($('#timeBarEnd'), (event) => viewTo(moveNearest(timeAt(event) - (twin.settings.horizon ?? 0))));
    // Between them: both move, the length kept.
    drag($('#timeBarShown'), (event, begin) => {
        const shift = timeAt(event) - begin.time;
        viewTo(moveNearest(twin.cycles[Math.min(begin.view, twin.cycles.length - 1)].now + shift));
    });
    // A click on the bar elsewhere looks at the move there.
    track.addEventListener('pointerdown', (event) => {
        if (!twin?.cycles.length || event.target !== track && !event.target.closest('#timeBarMarks')) return;
        viewTo(moveNearest(timeAt(event)));
    });
    // From the keyboard each handle is a slider: arrows a move, Page Up and Page Down the length shown, Home and End the record's ends.
    $('#timeBarEnd').addEventListener('keydown', (event) => {
        if (!twin?.cycles.length) return;
        const at = twin.view ?? twin.cycles.length - 1;
        const shown = Math.max(1, Math.round((viewed().now - (twin.shownTime?.start ?? viewed().anchor)) / Math.max(1, twin.settings.stride ?? 1)));
        const to = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, PageDown: at - shown, PageUp: at + shown, Home: 0, End: twin.cycles.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        viewTo(Math.min(twin.cycles.length - 1, Math.max(0, to)));
    });
    $('#timeBarStart').addEventListener('keydown', (event) => {
        if (!twin?.cycles.length) return;
        const cycle = viewed();
        const start = twin.shownTime?.start ?? cycle.anchor;
        const stride = twin.settings.stride ?? 1;
        const length = cycle.now - start;
        const to = { ArrowLeft: start - stride, ArrowDown: start - stride, ArrowRight: start + stride, ArrowUp: start + stride, PageDown: start - length, PageUp: start + length, Home: -Infinity, End: cycle.now - stride }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        startTo(Math.min(cycle.now - stride, to), true);
    });
    for (const button of document.querySelectorAll('.timeBarLengths button')) {
        button.addEventListener('click', () => {
            if (!twin) return;
            setSpan(button.dataset.span === 'recent' || button.dataset.span === 'all' ? button.dataset.span : Number(button.dataset.span));
        });
    }
}

// ---- Tabs (docs/proposals/twinFollowedStates.md, "The room with tabs") --------------------------------------------------------------
// The Overview first, where the room opens, then each tab, counting what leans and what is past the warning among its signals. A tab
// never opens by itself: an event about a signal offers Show, and the health bar's drift opens the Overview.
const tabNamed = (name) => twin.layout.tabs?.find((tab) => tab.name === name) ?? null;
// Whether a signal (by its name in the twin) is drawn in the column: every one without tabs, none on the Overview, the open tab's else.
function inColumn(name) {
    if (!twin.tab) return !isStateStrip(name) || (twin.layout.strips ?? []).includes(name);
    if (twin.tab === 'overview') return false;
    return tabNamed(twin.tab)?.items.includes(name) ?? false;
}
export const onTabShown = (name) => !twin?.tab || twin.tab === 'overview' || inColumn(name);
function driftsIn(cycle, names) {
    const counts = { lean: 0, bad: 0 };
    if (!cycle) return counts;
    for (const tile of twin.tiles) {
        if (names && !names.includes(tile.name)) continue;
        const drift = driftOf(trendOfSignal(cycle, tile.signal));
        if (drift !== 'good') counts[drift] += 1;
    }
    return counts;
}
const countLabel = ({ lean, bad }) => [bad ? `${bad} past the warning` : '', lean ? `${lean} leaning` : ''].filter(Boolean).join(', ');
function renderTabs() {
    const tabs = twin.layout.tabs ?? null;
    $('#roomTabs').hidden = !tabs;
    $('#arrangeTabs').textContent = tabs ? 'Arrange tabs…' : 'Arrange in tabs…';
    if (!tabs) {
        $('#roomTabs').replaceChildren();
        return;
    }
    const entries = [{ key: 'overview', name: 'Overview' }, ...tabs.map((tab) => ({ key: tab.name, name: tab.name }))];
    $('#roomTabs').replaceChildren(...entries.map(({ key, name }) => {
        const button = element('button', { type: 'button', role: 'tab' }, element('span', { textContent: name }), element('span', { className: 'tabCount bad', hidden: true }), element('span', { className: 'tabCount lean', hidden: true }));
        button.dataset.tab = key;
        button.setAttribute('aria-selected', String(twin.tab === key));
        button.tabIndex = twin.tab === key ? 0 : -1;
        button.addEventListener('click', () => openTab(key));
        if (key !== 'overview') {
            button.addEventListener('dragover', (event) => {
                if (!event.dataTransfer?.types.includes('text/plain') || key === twin.tab) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = event.altKey ? 'copy' : 'move';
                button.classList.add('dropTarget');
            });
            button.addEventListener('dragleave', () => button.classList.remove('dropTarget'));
            button.addEventListener('drop', (event) => {
                event.preventDefault();
                button.classList.remove('dropTarget');
                const name = event.dataTransfer?.getData('text/plain');
                if (name) placeIn(name, key, { move: !event.altKey });
            });
        }
        button.addEventListener('keydown', (event) => {
            const buttons = [...$('#roomTabs').children];
            const at = buttons.indexOf(button);
            const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
            if (to === undefined) return;
            event.preventDefault();
            const next = buttons[(to + buttons.length) % buttons.length];
            next.focus();
            next.click();
        });
        return button;
    }));
    countTabs(twin.cycles.at(-1));
}
// The counts follow the drift the events report, not a strip's own colour, so that one large jump does not make them flicker.
function countTabs(cycle) {
    for (const button of $('#roomTabs').children) {
        const counts = driftsIn(cycle, button.dataset.tab === 'overview' ? null : tabNamed(button.dataset.tab)?.items ?? []);
        for (const kind of ['bad', 'lean']) {
            const count = button.querySelector(`.tabCount.${kind}`);
            count.hidden = !counts[kind];
            count.textContent = String(counts[kind]);
        }
        button.title = countLabel(counts) || (button.dataset.tab === 'overview' ? '' : 'Drop a strip here to move it to this tab, with Option held to show it here too');
    }
}
// What is shown for the open tab: its strips and inputs, or the Overview's rows.
function showTab() {
    const overview = twin.tab === 'overview';
    $('#trendColumn').classList.toggle('overviewing', overview);
    $('#overview').hidden = !overview;
    $('#tiles').hidden = overview;
    $('#inputRows').hidden = overview;
    if (!overview) $('#overview').replaceChildren();
    buildTiles();
    renderInputs();
    renderTabs();
    engineerTabChanged();
}
function openTab(key) {
    twin.tab = key;
    showTab();
    renderView();
}
// A signal's strip: its tab opened (the first it is in) and the strip brought into view.
function showSignal(name) {
    if (!twin.layout.tabs) return;
    const tab = twin.layout.tabs.find((candidate) => candidate.items.includes(name));
    if (!tab) {
        openTab('overview');
        return;
    }
    openTab(tab.name);
    const tile = twin.tiles.find((candidate) => candidate.name === name);
    const input = twin.inputs.find((candidate) => twin.run.nameOf(candidate.signal) === name);
    (tile?.element ?? input?.element)?.scrollIntoView({ block: 'nearest' });
}
const showAction = (tile) => (twin.layout.tabs ? [{ label: 'Show', run: () => showSignal(tile.name) }] : []);

// The Overview: a row for each measured signal and each input, grouped by tab, what leans or is past the warning at the top, worst
// first. The rows hold still while the pointer or the keyboard is among them.
function drawOverview(cycle) {
    const list = $('#overview');
    if (list.children.length && list.matches(':hover, :focus-within')) return;
    const search = twin.overviewSearch ?? '';
    const matches = (name) => !search || name.toLowerCase().includes(search.toLowerCase());
    const tileRow = (tile) => {
        const shownAs = displayOf(tile.target?.unit);
        const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
        const readings = [...tile.measured].filter(([time]) => time <= cycle.now + 1e-9).sort((a, b) => a[0] - b[0]);
        const latest = readings.at(-1)?.[1];
        const drift = driftOf(trendOfSignal(cycle, tile.signal));
        const jump = cycle.jumps?.[tile.signal]?.jump;
        const row = element('button', { type: 'button', className: `overviewRow ${drift}` },
            element('strong', {}, swatch(tile.target), tile.target?.label ?? tile.name),
            element('span', { className: 'number', textContent: Number.isFinite(latest) ? `${shown(shownAs.at(latest))}${unit}` : '—' }),
            sparkline(everyFew(readings, 80).map(([, value]) => shownAs.at(value)), plotColors.measured),
            element('small', { textContent: `jumps ${Number.isFinite(jump) ? brief(shownAs.by(jump)) : '—'} of ±${brief(shownAs.by(tile.tolerance))}${unit}` }),
            element('span', { className: `state ${drift}`, textContent: drift === 'bad' ? 'past the warning' : drift === 'lean' ? `leaning ${trendOfSignal(cycle, tile.signal)?.direction ?? ''} the readings`.replace('  ', ' ') : 'in step' }));
        row.dataset.signal = tile.signal;
        if (tile.target) row.dataset.glow = `state:${tile.target.id}`;
        row.addEventListener('click', () => showSignal(tile.name));
        return row;
    };
    const inputRow = (input) => {
        const name = twin.run.nameOf(input.signal);
        const shownAs = displayOf(input.target?.unit);
        const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
        const readings = [...input.readings].filter(([time]) => time <= cycle.now + 1e-9).sort((a, b) => a[0] - b[0]);
        const row = element('button', { type: 'button', className: 'overviewRow input' },
            element('strong', {}, swatch(input.target), input.target?.label?.replace(/^Shared · /, '') ?? name),
            element('span', { className: 'number', textContent: readings.length ? `${shown(shownAs.at(readings.at(-1)[1]))}${unit}` : '—' }),
            sparkline(everyFew(readings, 80).map(([, value]) => shownAs.at(value)), plotColors.input),
            element('small', { textContent: 'input' }), element('span'));
        row.dataset.signal = input.signal;
        if (input.target) row.dataset.glow = `parameter:${input.target.id}`;
        row.addEventListener('click', () => showSignal(name));
        return row;
    };
    const rank = { bad: 0, lean: 1 };
    const attention = twin.tiles.filter((tile) => driftOf(trendOfSignal(cycle, tile.signal)) !== 'good' && matches(tile.target?.label ?? tile.name))
        .sort((a, b) => rank[driftOf(trendOfSignal(cycle, a.signal))] - rank[driftOf(trendOfSignal(cycle, b.signal))]);
    const group = (title, rows) => (rows.length ? element('section', {}, element('h4', { textContent: title }), ...rows) : null);
    const placed = new Set((twin.layout.tabs ?? []).flatMap((tab) => tab.items));
    const groups = [
        group('Needs attention', attention.map(tileRow)),
        ...(twin.layout.tabs ?? []).map((tab) => group(tab.name, [
            ...twin.tiles.filter((tile) => tab.items.includes(tile.name) && !attention.includes(tile) && matches(tile.target?.label ?? tile.name)).map(tileRow),
            ...twin.inputs.filter((input) => tab.items.includes(twin.run.nameOf(input.signal)) && matches(input.target?.label ?? input.signal)).map(inputRow)
        ])),
        group('In no tab', twin.tiles.filter((tile) => !placed.has(tile.name) && !attention.includes(tile) && matches(tile.target?.label ?? tile.name)).map(tileRow))
    ].filter(Boolean);
    const searchBox = twin.overviewSearchBox ??= (() => {
        const box = element('input', { type: 'search', placeholder: 'Find a signal', className: 'overviewSearch' });
        box.setAttribute('aria-label', 'Find a signal');
        box.addEventListener('input', () => {
            twin.overviewSearch = box.value;
            list.replaceChildren();
            drawOverview(twin.view === null ? twin.cycles.at(-1) : twin.cycles[twin.view]);
        });
        return box;
    })();
    list.replaceChildren(searchBox, ...(groups.length ? groups : [element('p', { className: 'empty', textContent: 'No signal matches.' })]));
}

// ---- Events ----------------------------------------------------------------------------------------------------------------------
// One list, timed, newest first: warnings, the twin falling behind, the engine restarted, what the source says, changes made, the end.
// actions: [{ label, run }] offered on the event, such as replaying a recording.
// An estimated signal's band: how many of its readings fell outside the 10th to 90th percentile the twin had forecast for them, where
// about one in five is honest; far more, the twin is surer than it should be (its band too narrow), far fewer, more cautious than it
// need be. Judged against the band as it is drawn ahead of now, at every lead up to the horizon (`ahead`, src/windowSession.mjs), so
// the inputs' uncertainty, which widens only what lies ahead, is in what is judged when it is on; until a reading has met a forecast,
// nothing is said.
function bandOf(tile, cycles) {
    const outside = cycles.reduce((sum, item) => sum + (item.estimate?.ahead?.[tile.signal]?.outside ?? 0), 0);
    const total = cycles.reduce((sum, item) => sum + (item.estimate?.ahead?.[tile.signal]?.total ?? 0), 0);
    if (!total) return null;
    const share = Math.round((outside / total) * 100);
    const word = share > 35 ? 'too narrow' : share < 8 ? 'too wide' : 'honest';
    const inputs = twin?.settings?.estimator?.inputUncertainty === false
        ? 'The inputs\' uncertainty is left out of the band (the engineer\'s view turns it on), so this judges the model\'s and the readings\' uncertainty alone.'
        : 'The band takes in the inputs\' uncertainty too, how far their forecasts have been off, so this judges all of it.';
    const advice = word === 'too narrow' ? 'The twin is surer than it should be: give the readings more noise, or let the model drift more, in the engineer\'s view.'
        : word === 'too wide' ? 'The twin is more cautious than it need be: less noise, or less drift, would tighten it.' : '';
    return {
        word, share,
        text: `band ${word} · ${share}% outside`,
        title: `${outside} of ${total} times a reading fell outside the 10th to 90th percentile the twin had forecast for it; about 20% is honest. Each reading is judged against the band each earlier move drew for it ahead of that move's now, at whatever lead up to the horizon it was, the readings' noise included. ${inputs} ${advice}`.trim()
    };
}

export function addEvent(kind, text, detail = '', time = null, actions = []) {
    if (!twin) return;
    const event = { at: new Date(), kind, text, detail: [detail, time === null ? '' : dataTime(time)].filter(Boolean).join(' · ') };
    showEvent(event, actions);
}

function showEvent(event, actions = []) {
    twin.events.unshift(event);
    twin.events.length = Math.min(twin.events.length, 500);
    const { kind, text } = event;
    const body = element('div', {}, text);
    if (event.detail) body.append(element('small', { textContent: event.detail }));
    for (const action of actions) {
        const button = element('button', { type: 'button', textContent: action.label });
        button.addEventListener('click', action.run);
        body.append(button);
    }
    const item = element('li', { className: kind }, element('time', { textContent: clock(event.at), dateTime: event.at.toISOString() }), body);
    $('#eventsList').prepend(item);
    while ($('#eventsList').children.length > 500) $('#eventsList').lastElementChild.remove();
}

// The last run's events kept with the project, so the next shift sees what happened.
function keepRecord() {
    if (!twin) return;
    host.saveRecord({ startedAt: twin.startedAt.toISOString(), events: twin.events.map((event) => ({ at: event.at.toISOString(), kind: event.kind, text: event.text, detail: event.detail })) });
}

// How fast the model drifts, given in its unit an hour, as the room says it: in the unit of time that suits the span the drift is judged
// over ("0.48 °C an hour", "0.04 rad/s a second").
function driftRate(twin, perHour, shownAs, unit) {
    const per = rateUnit(twin.settings.trendSpan ?? 3600);
    return `${brief(shownAs.by(perHour * per.seconds / 3600))}${unit} ${per.word}`;
}

// A signal's trend on a move: its own, or (from a twin that judged only its first signal) the move's when it is this signal's.
const trendOfSignal = (cycle, signal) => cycle.trends?.[signal] ?? (cycle.trend?.signal === signal ? cycle.trend : null);
const driftOf = (trend) => (trend?.alarm ? 'bad' : trend?.direction && trend.direction !== 'none' ? 'lean' : 'good');

function cycleEvents(cycle, stats) {
    if (twin.cycles.length === 1) addEvent('good', 'The twin is live: its first move is made', '', cycle.now);
    // Each measured signal on its own: a bedroom drifting while the other rooms stay in step is said of the bedroom.
    const estimating = Object.values(cycle.corrections ?? {}).some((correction) => correction?.estimate);
    for (const tile of twin.tiles) {
        const trend = trendOfSignal(cycle, tile.signal);
        if (!trend) continue;
        const drift = driftOf(trend);
        if (drift === (twin.drifts[tile.signal] ?? 'good')) continue;
        twin.drifts[tile.signal] = drift;
        const name = tile.target?.label ?? tile.signal;
        const shownAs = displayOf(tile.target?.unit);
        const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
        const jumps = `the model drifts from the readings by ${driftRate(twin, Math.abs(trend.ratePerHour ?? 0), shownAs, unit)}, judged over ${spanText(twin.settings.trendSpan ?? 3600)}`;
        const advice = estimating ? '' : '. An engineer can refit on the latest window to find what changed, or estimate the signal and track the tunable parameters as it goes';
        if (drift === 'bad') addEvent('bad', `${name} is drifting past the warning`, `${jumps}; it warns at ${driftRate(twin, twin.settings.alertAt * (tile.tolerance ?? 0), shownAs, unit)}${advice}`, cycle.now, showAction(tile));
        else if (drift === 'lean') addEvent('lean', `${name} is leaning ${trend.direction} the readings`, jumps, cycle.now, showAction(tile));
        else addEvent('good', `${name} is back in step with the readings`, '', cycle.now, showAction(tile));
    }
    // The model running away, said once a run, with the likeliest cause: a time step too long for it.
    const runaway = cycle.runaway?.[0];
    if (runaway && !twin.ranAway) {
        twin.ranAway = true;
        const tile = twin.tiles.find((candidate) => candidate.signal === runaway.signal);
        const shownAs = displayOf(tile?.target?.unit);
        const unit = shownAs.unit ? ` ${shownAs.unit}` : '';
        const value = Number.isFinite(runaway.value) ? `${Number(shownAs.at(runaway.value).toPrecision(3))}${unit}` : 'a value that is not a number';
        const own = twin.outline.timeStep;
        const step = Number(twin.settings.timeStep);
        addEvent('bad', `The model ran away: ${tile?.target?.label ?? tile?.name ?? runaway.signal} reached ${value}, against a reading of ${Number(shownAs.at(runaway.reading).toPrecision(3))}${unit}`,
            own && step > own * (1 + 1e-9)
                ? `The twin steps every ${formatSpan(step)}, longer than the ${formatSpan(own)} the model's own runs take: a fast model can grow without end at a step too long for it. Shorten the time step under Engineer, Timing.`
                : `A time step too long for the model (now ${formatSpan(step)}) is the usual cause: shorten it under Engineer, Timing.`, cycle.now);
    }
    // An input reading the source changed after the twin had run on it (a logger's correction, a reading marked bad, one that came late).
    for (const correction of cycle.inputCorrections ?? []) {
        const what = `${inputName(correction.signal)}'s reading at ${dataTime(correction.time)} changed after the twin had run on it`;
        if (correction.applied === null && Number.isFinite(correction.late)) {
            addEvent('lean', `${what}: ${formatSpan(correction.late)} late, later than it applies readings`, `Running the twin again from before it takes about ${correction.seconds < 1 ? 'a second' : formatSpan(Math.ceil(correction.seconds))}, with the next move. How late is applied: Engineer, Readings that come late.`, cycle.now,
                [{ label: 'Apply it anyway', run: () => applyLate() }]);
        } else if (correction.applied === null && /record/.test(correction.reason ?? '')) addEvent('lean', `${what}, and could not be applied: ${correction.reason}`, '', cycle.now);
        else if (correction.applied === null) addEvent('lean', `${what}: it is used from here, but the estimate made before it is kept`, `The estimator's members are not run again over the past (${correction.reason}).`, cycle.now);
        else if (correction.reason) addEvent('lean', `${what}: the twin was run again with it from ${dataTime(correction.from)}`, 'Before that, the twin had restarted (its first move, a refit or a model change), so it keeps what it ran on the reading as it was.', cycle.now);
        else addEvent('info', `${what}: the twin ${correction.applied === 'rebuilt' ? `was run again with it from ${dataTime(correction.from)}` : 'uses the corrected reading from this move on'}`, 'The moves already made keep their record.', cycle.now);
    }
    twin.drift = driftOf(cycle.trend);
    if (stats.passedOver && !twin.stats.passedOver) addEvent('info', `The twin started at the latest readings, passing over ${plural(stats.passedOver, 'move')} of what the source already held`, '', cycle.now);
    if (stats.skipped > twin.stats.skipped) addEvent('lean', `The twin fell behind the data, and skipped ${plural(stats.skipped - twin.stats.skipped, 'move')} to keep up`, 'a longer stride or a shorter window (Engineer, Timing) keeps up', cycle.now);
    if (stats.recoveries > twin.stats.recoveries) addEvent('lean', 'The engine stopped, and was started again from the last move', '', cycle.now);
    twin.stats = { skipped: stats.skipped ?? 0, recoveries: stats.recoveries ?? 0, passedOver: stats.passedOver ?? 0 };
}

async function applyLate() {
    try {
        if (!await host.api.liveTwin.applyLate()) addEvent('info', 'There is nothing that came late left to apply');
    } catch (error) {
        addEvent('lean', 'What came late was not applied', cleanError(error));
    }
}

// A reading held to be drawn; past twice what is held, all but the latest are let go of, for the record to give.
function hold(map, time, value) {
    map.set(time, value);
    twin.firstTime = Math.min(twin.firstTime, time);
    if (map.size <= 2 * keptReadings) return;
    const kept = [...map].sort((a, b) => a[0] - b[0]).slice(-keptReadings);
    map.clear();
    for (const [at, held] of kept) map.set(at, held);
}

// Of what the twin infers, what is said and drawn of it at the earliest move still held.
function letGoOfInferred() {
    const span = Number(twin.settings.window) > 0 ? Number(twin.settings.window) : 3600;
    const from = (twin.cycles[0]?.now ?? 0) - 14 * span;
    for (const entries of [twin.inferred, twin.tracked]) {
        for (const { history, spreads } of entries.values()) for (const map of [history, spreads]) for (const time of map.keys()) {
            if (time >= from) break;
            map.delete(time);
        }
    }
}

// What the record has of a name between two times: what has been read of it, which is asked for when it does not reach so far, or is far
// coarser than it could be.
function older(name, start, end) {
    const kept = twin.older.get(name);
    if (!kept || kept.start > start + 1e-9 || kept.end < end - 1e-9 || kept.end - kept.start > 4 * (end - start)) twin.olderWanted.set(name, { start, end });
    return (kept?.samples ?? []).filter(({ time }) => time >= start && time < end);
}

// A signal's readings over the time shown, in order: those held, and before them the record's.
function withOlder(name, map, time) {
    const held = [...map].sort((a, b) => a[0] - b[0]);
    const from = time.start - (time.end - time.start) * 0.02;
    if (!(map.size >= keptReadings) || !(held[0][0] > Math.max(from, twin.firstTime) + 1e-9)) return held;
    return [...older(name, Math.max(from, twin.firstTime), held[0][0]).map(({ time: at, value }) => [at, value]), ...held];
}

let askingOlder = false;
async function askOlder() {
    if (askingOlder || !twin?.olderWanted.size || !host.api.liveTwin.readRecord) return;
    askingOlder = true;
    const asked = twin;
    const wanted = new Map(asked.olderWanted);
    asked.olderWanted.clear();
    const start = Math.min(...[...wanted.values()].map((one) => one.start));
    const end = Math.max(...[...wanted.values()].map((one) => one.end));
    try {
        const answer = await host.api.liveTwin.readRecord([...wanted.keys()], { startTime: start, endTime: end, maxPoints: olderPoints });
        // Asked for and not there (no record, or none of it) is not asked for again until more is wanted.
        for (const name of wanted.keys()) asked.older.set(name, { start, end, samples: answer.find((series) => series.name === name)?.samples ?? [] });
    } catch {
        for (const name of wanted.keys()) asked.older.set(name, { start, end, samples: [] });
    } finally {
        askingOlder = false;
    }
    if (twin === asked) renderView();
}

export function handleEvent(update) {
    if (!twin) return;
    if (update.type === 'cycle') {
        const { stats, cycle } = update;
        twin.cycles.push(cycle);
        // The oldest moves are let go of, so a twin that runs for days keeps a steady footprint; a view scrubbed back keeps its move.
        if (twin.cycles.length > keptCycles) {
            twin.cycles.shift();
            twin.letGo = true;
            if (twin.view !== null) twin.view = Math.max(0, twin.view - 1);
        }
        for (const tile of twin.tiles) for (const row of cycle.window[tile.signal] ?? []) hold(tile.measured, row.time, row.measured);
        for (const input of twin.inputs) for (const reading of cycle.inputChanges?.[input.signal] ?? []) hold(input.readings, reading.time, reading.value);
        collectInferred(cycle);
        letGoOfInferred();
        tellDetailed();
        // How the twin keeps up with the data, in words: the engine's own speed beside the speed the data arrives at reads as a
        // contradiction, so the exact figure is kept for the tooltip.
        const arriving = arrivingSpeed();
        const headroom = Number.isFinite(stats.realTimeFactor) && Number.isFinite(arriving) ? stats.realTimeFactor / arriving : Infinity;
        const pace = headroom >= 10 ? 'keeping up easily' : headroom >= 1.5 ? 'keeping up' : 'only just keeping up';
        const behind = stats.lagSeconds > 2 * twin.settings.stride;
        $('#healthTwin').textContent = `Live · ${plural(stats.cycles, 'move')} · ${behind ? `${Math.round(stats.lagSeconds / 60)} min behind the data` : pace}`;
        $('#healthTwin').title = `The model runs ${Number.isFinite(stats.realTimeFactor) ? formatNumber(Math.round(stats.realTimeFactor)) : 'far more'} times faster than real time${Number.isFinite(arriving) ? `, and the data arrives at ${arriving}×` : ''}; a move takes ${(stats.cycleSeconds.median * 1000).toFixed(1)} ms.`;
        $('#healthTwin').className = `healthItem ${headroom >= 1.5 && !behind ? 'good' : 'lean'}`;
        const alarm = cycle.trend?.alarm;
        // In step, but an estimated signal's band too narrow: said with it, so the chip does not say all is well beside a strip that
        // says most readings fall outside what the twin expected.
        const narrow = twin.tiles.filter((tile) => tile.estimated && bandOf(tile, twin.cycles)?.word === 'too narrow');
        const leaningNow = cycle.trend?.direction !== 'none';
        // An input handed to the model whose state went past the input's limits for much of the forecast: the forecast runs on a course
        // the input could not take, so the room does not call the twin in step; it says which input, and how much of the forecast.
        const held = twin.inputs.map((input) => ({ input, held: cycle.projections?.[input.signal]?.held })).filter((entry) => entry.held?.share >= heldShare);
        const heldName = (entry) => entry.input.target?.label.replace(/^Shared · /, '') ?? entry.input.signal;
        $('#healthDrift').className = `healthItem ${alarm ? 'bad' : leaningNow || narrow.length || held.length ? 'lean' : 'good'}`;
        $('#healthDrift').textContent = alarm ? 'Drifting past the warning' : leaningNow ? 'Leaning'
            : held.length ? `Forecast held at ${heldName(held[0])}'s limits${held.length > 1 ? ', and others' : ''}` : narrow.length ? 'In step · band too narrow' : 'In step';
        const worst = twin.tiles.find((tile) => tile.signal === cycle.trend?.signal);
        $('#healthDrift').title = alarm || leaningNow ? `${worst?.target?.label ?? cycle.trend?.signal}${twin.tiles.filter((tile) => driftOf(trendOfSignal(cycle, tile.signal)) !== 'good').length > 1 ? ', and others' : ''}`
            : held.length ? held.map((entry) => `${heldName(entry)} follows the model past now, but what it follows went past its limits (to ${Number(entry.held.furthest.toPrecision(4))}, against ${entry.held.limits.minimum} to ${entry.held.limits.maximum}) for ${Math.round(100 * entry.held.share)}% of the forecast: the forecast is not one to trust until the state it follows is a controller's output in its unit, or its limits are right.`).join(' ')
            : narrow.length ? `The model keeps to the readings, but more of ${narrow.map((tile) => tile.target?.label ?? tile.signal).join(', ')}'s readings fall outside the twin's band than an honest band lets through: it is surer than it should be`
            : 'Every measured signal is in step';
        cycleEvents(cycle, stats);
        // The moves that may be looked back at, kept current whether or not this move is drawn yet.
        $('#timeScrub').max = String(twin.cycles.length - 1);
        if (twin.view === null) {
            $('#timeScrub').value = String(twin.cycles.length - 1);
            scheduleView();
        } else {
            $('#timeLabel').textContent = `${dataTime(twin.cycles[twin.view].now)} · ${plural(twin.cycles.length - 1 - twin.view, 'move')} ago`;
        }
        engineerCycle(twin, cycle);
        reportStatus();
    } else if (update.type === 'timing') {
        // The timing chosen from a live source's first readings: what the room draws and the engineer shows from now on.
        const { window, stride, horizon, trendSpan, alertAt, timeStep, spacing } = update;
        Object.assign(twin.settings, { window, stride, horizon, trendSpan, alertAt, timeStep });
        Object.assign(twin.run.live, { window, stride, horizon, trendSpan, timeStep, alertRate: alertAt > 0 ? alertAt * (twin.tiles[0]?.tolerance ?? 0) : 0 });
        $('#sandboxMinutes').value = String(Math.max(1, Math.round(horizon / 60)));
        twin.timingKnown = true;
        if (!twin.cycles.length) $('#healthTwin').textContent = 'Starting the twin…';
        refreshWaits();
        addEvent('info', 'The twin\'s timing follows the readings', `The readings come every ${formatSpan(spacing)}, so the twin uses ${timingText({ window, stride })}, a ${formatSpan(horizon)} forecast and a ${formatSpan(timeStep)} time step, and judges the drift over ${spanText(trendSpan)}. Change it under Engineer, Timing.`);
        if (engineerOn()) showTiming(twin);
    } else if (update.type === 'note') {
        $('#roomStatus').textContent = update.message;
        addEvent('info', update.message);
    } else if (update.type === 'ended') {
        // A move still waiting to be drawn is drawn now: the end is seen as it is.
        if (viewTimer !== null) renderView();
        twin.running = false;
        twin.ended = update.reason;
        twin.recordedTo = update.recordedTo ?? null;
        // A twin that stopped on an error has said why (the end that follows it does not say it again over the reason).
        if (!twin.failed) {
            $('#healthTwin').className = 'healthItem';
            $('#healthTwin').textContent = update.reason === 'played' ? `The whole log has been played: ${plural(twin.cycles.length, 'move')}` : `Stopped after ${plural(twin.cycles.length, 'move')}`;
            addEvent('info', update.reason === 'played' ? 'The whole log has been played' : 'The twin was stopped', plural(twin.cycles.length, 'move'), twin.cycles.at(-1)?.now ?? null);
        }
        if (update.recordedTo) {
            const path = update.recordedTo;
            $('#roomStatus').textContent = `What the source sent is recorded in ${path}.`;
            addEvent('info', 'What the source sent is recorded, to replay later', path, null, [
                { label: 'Replay this recording', run: () => host.replayRecording(path) },
                { label: 'Show in folder', run: () => host.api.liveTwin.showRecording(path) }
            ]);
        }
        if (update.recordingLate) addEvent('lean', `${plural(update.recordingLate, 'reading')} came after later ones`, 'they reached the twin, but a log only goes forward, so the recording could not hold them');
        closeSandbox();
        keepRecord();
        engineerCycle(twin, null);
        reportStatus();
    } else if (update.type === 'error') {
        if (viewTimer !== null) renderView();
        twin.running = false;
        twin.failed = update.message;
        $('#healthTwin').className = 'healthItem bad';
        $('#healthTwin').textContent = `Stopped: ${update.message}`;
        addEvent('bad', 'The twin stopped', update.message);
        keepRecord();
        engineerCycle(twin, null);
        reportStatus();
    }
}

// ---- A change to the model in the project window -------------------------------------------------------------------------------
// { revision, change }: what changed from the version the twin runs, in words, or null where nothing it runs on has (a node moved,
// a value kept from here), worked out in the project window (src/twinOutline.mjs).
export function modelChanged({ revision, change }) {
    if (!twin?.running) return;
    twin.pending = change ? { revision, change } : null;
    refreshBanner();
}

function refreshBanner() {
    if (!twin?.pending || twin.pending.change === twin.dismissed) {
        $('#modelBanner').hidden = true;
        return;
    }
    $('#modelBanner').hidden = false;
    const engineer = engineerOn();
    $('#modelBannerText').textContent = `The model has changed in the project window: ${twin.pending.change}.${engineer ? ' Applied, the twin starts again from its latest move with it.' : ' An engineer can apply it to the twin (Engineer).'}`;
    $('#modelApply').hidden = !engineer;
}

async function applyModelChange() {
    if (!twin?.pending || !twin.running) return;
    const said = twin.pending.change;
    $('#modelApply').disabled = true;
    $('#modelBannerText').textContent = 'Applying the change to the twin…';
    try {
        // The model goes from the project window to the engine's side, as it is now.
        const outcome = await host.api.liveTwin.applyModel();
        const takesEffect = Number.isFinite(outcome?.takesEffect) ? outcome.takesEffect : twin.cycles.at(-1).now;
        twin.outline = host.outline() ?? twin.outline;
        twin.pending = null;
        addEvent('info', 'The model\'s change was applied to the twin', `${said}; the twin runs on with it from ${dataClock(takesEffect)} of data, its latest window run again with it${outcome.added.length ? `, ${plural(outcome.added.length, 'new state')} at ${outcome.added.length === 1 ? 'its' : 'their'} initial value${outcome.added.length === 1 ? '' : 's'}` : ''}`, takesEffect);
        engineerOpened(twin);
    } catch (error) {
        addEvent('bad', 'The model\'s change was not applied', cleanError(error));
        $('#modelBannerText').textContent = `The model's change could not be applied: ${cleanError(error)}`;
        return;
    } finally {
        $('#modelApply').disabled = false;
    }
    refreshBanner();
}

// ---- Trying something: a sandbox from now ----------------------------------------------------------------------------------------
async function openSandbox() {
    if (!twin?.running || twin.sandbox) return;
    if (!twin.cycles.length) {
        $('#roomStatus').textContent = notYet() ?? '';
        return;
    }
    try {
        const opened = await host.api.liveTwin.detach();
        const cycle = twin.cycles.at(-1);
        // Its inputs as the sandbox starts from them (the session's latest move, which may be newer than the one drawn here).
        const startInputs = opened.startInputs ?? cycle.inputs ?? {};
        twin.sandbox = { startedAt: opened.time, ranFor: 0, tried: [], series: null, cycle, startInputs };
        twin.view = null;
        const slots = [];
        sandboxTargets = [];
        $('#sandboxInputs').replaceChildren(...twin.inputs.map((input) => {
            const field = element('input', { type: 'number', step: 'any', value: String(startInputs[input.signal] ?? '') });
            field.dataset.signal = input.signal;
            const name = input.target?.label.replace(/^Shared · /, '') ?? input.signal;
            field.setAttribute('aria-label', `${name} from now`);
            const label = element('label', { className: 'field inline' }, element('span', { textContent: `${name}${input.target?.unit ? ` (${input.target.unit})` : ''}` }), field);
            if (!input.target?.symbol) return label;
            // A control bound to the input's parameter (by its symbol) moves this field, and while the sandbox follows the controls,
            // the input itself.
            const shared = twin.outline.shared.find((parameter) => parameter.id === input.target.id);
            const range = liveRange(shared ?? { value: Number(field.value) || 0 });
            field.addEventListener('input', () => steering.sliderMoved(input.signal));
            sandboxTargets.push({
                key: input.signal, symbol: input.target.symbol, name, unit: input.target.unit ?? '', range,
                value: () => Number(field.value) || 0,
                show: (value) => { field.value = String(value); },
                apply: (value) => {
                    field.value = String(value);
                    twin?.sandbox?.following?.queue.push({ signal: input.signal, value });
                }
            });
            const slot = element('span', {});
            slots.push([slot, input.signal]);
            return element('span', { className: 'sandboxInput' }, label, slot);
        }));
        steering.setTargets(sandboxTargets);
        for (const [slot, key] of slots) steering.decorate(slot, key);
        refreshFollowOffer();
        if (!twin.inputs.length) $('#sandboxInputs').replaceChildren(element('span', { className: 'hint', textContent: 'No input is mapped: run ahead to see the twin\'s own course.' }));
        $('#sandboxStatus').textContent = `From ${dataClock(opened.time)} of data.`;
        // Following the controls starts at the pace the data arrives at, the fastest offered at or below it: real time for a motor steered
        // by hand, ten minutes a second for a log played at 600×.
        const paces = [...$('#sandboxPace').options].map((option) => Number(option.value));
        $('#sandboxPace').value = String(paces.filter((pace) => pace <= arrivingSpeed()).at(-1) ?? paces[0]);
        $('#sandboxBar').hidden = false;
        $('#trySomething').disabled = true;
    } catch (error) {
        $('#roomStatus').textContent = `Could not try something: ${cleanError(error)}`;
    }
}

async function runSandbox() {
    const sandbox = twin?.sandbox;
    if (!sandbox) return;
    $('#sandboxRun').disabled = true;
    $('#sandboxStatus').className = 'status';
    $('#sandboxStatus').textContent = 'Running ahead…';
    try {
        for (const field of $$('#sandboxInputs input')) {
            const value = Number(field.value);
            const before = sandbox.tried.filter((step) => step.signal === field.dataset.signal).at(-1)?.value ?? sandbox.startInputs?.[field.dataset.signal];
            if (field.value.trim() === '' || !Number.isFinite(value) || value === before) continue;
            await host.api.liveTwin.sandboxSetInput(field.dataset.signal, value);
        }
        const seconds = Number($('#sandboxMinutes').value) * 60;
        if (!(seconds > 0)) throw new Error('Run ahead for a positive number of minutes.');
        const result = await host.api.liveTwin.sandboxRunFor(seconds);
        takeSandboxResult(sandbox, result);
        $('#sandboxStatus').className = 'status good';
        $('#sandboxStatus').textContent = `Ran ahead to ${dataClock(result.time)}${result.tried.length ? ` with ${result.tried.map((step) => `${inputName(step.signal)} ${Number(Number(step.value).toPrecision(4))}${inputUnit(step.signal)}`).join(', ')}` : ' with nothing changed'}.`;
        renderView();
    } catch (error) {
        $('#sandboxStatus').className = 'status warning';
        $('#sandboxStatus').textContent = cleanError(error);
    } finally {
        $('#sandboxRun').disabled = false;
    }
}

function takeSandboxResult(sandbox, result) {
    sandbox.tried = result.tried;
    sandbox.ranFor = result.time - sandbox.startedAt;
    const previous = sandbox.series ?? {};
    sandbox.series = Object.fromEntries(Object.entries(result.series).map(([signal, samples]) => [signal, thinned([...(previous[signal] ?? []), ...samples])]));
}

// What was tried, drawn from a few thousand points however long it is followed: past the limit, the points are kept evenly spaced in
// time over the whole run, at most half the limit of them (and the last kept). Following the controls adds a run ahead twenty times a
// second, and kept whole, a motor at a millisecond grows by tens of thousands of points a second. (Halving by index instead let the
// start of the run decay away, each halving thinning it again while the newest arrived whole.)
const sandboxDrawnLimit = 4000;
function thinned(samples) {
    if (samples.length <= sandboxDrawnLimit) return samples;
    const spacing = (samples.at(-1).time - samples[0].time) / (sandboxDrawnLimit / 2);
    const kept = [samples[0]];
    for (const sample of samples.slice(1, -1)) if (sample.time >= kept.at(-1).time + spacing) kept.push(sample);
    kept.push(samples.at(-1));
    return kept;
}

// Follow the controls is offered once a control drives one of the sandbox's inputs.
function refreshFollowOffer() {
    const offered = Boolean(twin?.sandbox) && sandboxTargets.some((target) => steering.isBound(target.key));
    $('#sandboxFollowControls').hidden = !offered;
    if (!offered && twin?.sandbox?.following) stopFollowing();
}

// Following the controls: the sandbox runs ahead continuously at the pace chosen beside it, each input taking the value its control
// has as it goes (sent by the size of each change, so what was tried is a short list of steps), and the tiles draw its course as it
// grows. It runs on the sandbox's own engine; the live twin is never touched. A slow model falls behind the pace and simply runs as
// fast as it can, rather than leaping ahead to catch up.
async function followControls() {
    if (!twin?.sandbox || twin.sandbox.following) return;
    // Started again from the live twin's latest move when the live twin has moved on since the copy was made: steered in real time, what
    // is done must be drawn at the right-hand edge as it is done, not back where Try something was opened, behind the live data and soon
    // scrolled away. What was tried in the copy before is kept as a draft, as Back to live keeps it; what the person changed in the fields is
    // carried over.
    const latest = twin.cycles.at(-1)?.now;
    if (twin.running && Number.isFinite(latest) && twin.sandbox.startedAt + twin.sandbox.ranFor < latest - 1e-9) {
        // Only what the person changed is carried over: a field still showing what the old copy had (its start, or its last value tried)
        // takes the new move's input instead. Carried whole, a voltage read during a ramp at 11 s was applied at 18 s, a change nobody
        // made, while the motor was receiving 12 V.
        const old = twin.sandbox;
        const had = (signal) => old.tried.filter((step) => step.signal === signal).at(-1)?.value ?? old.startInputs?.[signal];
        const fields = Object.fromEntries($$('#sandboxInputs input')
            .filter((field) => field.value.trim() !== '' && Number(field.value) !== had(field.dataset.signal))
            .map((field) => [field.dataset.signal, field.value]));
        await closeSandbox();
        await openSandbox();
        if (!twin?.sandbox) return;
        for (const field of $$('#sandboxInputs input')) if (fields[field.dataset.signal] !== undefined) field.value = fields[field.dataset.signal];
        refreshFollowOffer();
    }
    const sandbox = twin.sandbox;
    const following = { queue: [], startedWall: performance.now(), startedModel: sandbox.startedAt + sandbox.ranFor };
    // What the fields say as it starts goes first: a value typed or moved before.
    for (const field of $$('#sandboxInputs input')) {
        const value = Number(field.value);
        const before = sandbox.tried.filter((step) => step.signal === field.dataset.signal).at(-1)?.value ?? sandbox.startInputs?.[field.dataset.signal];
        if (field.value.trim() !== '' && Number.isFinite(value) && value !== before) following.queue.push({ signal: field.dataset.signal, value });
    }
    sandbox.following = following;
    $('#sandboxFollow').setAttribute('aria-pressed', 'true');
    $('#sandboxFollow').textContent = 'Pause';
    $('#sandboxRun').disabled = true;
    const step = Number(twin.settings.timeStep) > 0 ? Number(twin.settings.timeStep) : 60;
    let drawnAt = 0;
    following.done = (async () => {
        while (twin?.sandbox === sandbox && sandbox.following === following) {
            try {
                const pace = Number($('#sandboxPace').value) || 60;
                const reached = sandbox.startedAt + sandbox.ranFor;
                let wanted = following.startedModel + pace * (performance.now() - following.startedWall) / 1000;
                // More than two seconds behind: carry on from where it is.
                if (wanted - reached > 2 * pace) {
                    Object.assign(following, { startedWall: performance.now(), startedModel: reached });
                    wanted = reached;
                }
                for (const { signal, value } of following.queue.splice(0)) await host.api.liveTwin.sandboxSetInput(signal, value);
                if (wanted - reached >= step) {
                    const result = await host.api.liveTwin.sandboxRunFor(Math.floor((wanted - reached) / step) * step);
                    if (twin?.sandbox !== sandbox) break;
                    takeSandboxResult(sandbox, result);
                    if (performance.now() - drawnAt > 250) {
                        drawnAt = performance.now();
                        $('#sandboxStatus').className = 'status good';
                        $('#sandboxStatus').textContent = `Following the controls: ${dataClock(result.time)}${result.tried.length ? `, ${result.tried.length} ${result.tried.length === 1 ? 'change' : 'changes'} tried` : ''}. Pause, then Run ahead for a set time.`;
                        renderView();
                    }
                }
            } catch (error) {
                if (twin?.sandbox === sandbox) {
                    $('#sandboxStatus').className = 'status warning';
                    $('#sandboxStatus').textContent = cleanError(error);
                }
                break;
            }
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        if (sandbox.following === following) sandbox.following = null;
        if (twin?.sandbox === sandbox) {
            $('#sandboxFollow').setAttribute('aria-pressed', 'false');
            $('#sandboxFollow').textContent = 'Follow the controls';
            $('#sandboxRun').disabled = false;
            renderView();
        }
    })();
}

// Pause holds the sandbox where it is; Run ahead carries on from there, and so does Follow the controls unless the live twin has moved
// on meanwhile (then it starts again from the latest move).
async function stopFollowing() {
    const following = twin?.sandbox?.following;
    if (!following) return;
    twin.sandbox.following = null;
    await following.done;
}

// Back to live: nothing the sandbox did reaches the twin. What was tried is kept as a draft scenario with the project.
export async function closeSandbox() {
    const sandbox = twin?.sandbox;
    if (!sandbox) return;
    await stopFollowing();
    sandboxTargets = [];
    steering.setTargets([]);
    twin.sandbox = null;
    $('#sandboxFollowControls').hidden = true;
    $('#sandboxBar').hidden = true;
    reportStatus();
    const closed = await host.api.liveTwin.sandboxClose().catch(() => null);
    const tried = closed?.tried ?? sandbox.tried;
    if (tried.length || sandbox.ranFor > 0) {
        try {
            const kept = await host.askProject('keepScenario', {
                logFileName: twin.run.logFileName ?? '', startedAt: sandbox.startedAt, ranFor: sandbox.ranFor,
                settings: { window: twin.settings.window, stride: twin.settings.stride, horizon: twin.settings.horizon }, tried,
                inputs: Object.fromEntries(twin.inputs.map((input) => [input.signal, { name: input.target?.label.replace(/^Shared · /, '') ?? input.signal, unit: input.target?.unit ?? '' }]))
            });
            if (kept?.kept) addEvent('info', `What was tried is kept as a draft scenario, "${kept.name}"`, kept.dropped ? `the oldest, "${kept.dropped}", made room for it` : 'with the project', sandbox.startedAt);
        } catch (error) {
            addEvent('lean', 'What was tried could not be kept', cleanError(error));
        }
        refreshScenarios();
    }
    renderView();
}

// The project's scenarios: renamed or deleted here, as in the project.
async function refreshScenarios() {
    let scenarios = [];
    try {
        scenarios = await host.askProject('scenarios');
    } catch {
        scenarios = [];
    }
    if (!twin) return;
    twin.scenarios = scenarios;
    $('#scenariosToggle').hidden = !scenarios.length;
    $('#scenariosToggle').textContent = `Scenarios (${scenarios.length})`;
    $('#scenarioList').replaceChildren(...scenarios.map((scenario) => {
        const name = element('input', { value: scenario.name });
        name.setAttribute('aria-label', 'Scenario name');
        name.addEventListener('change', () => host.askProject('renameScenario', { id: scenario.id, name: name.value }).then(refreshScenarios));
        const remove = element('button', { type: 'button', textContent: 'Delete', className: 'small' });
        remove.addEventListener('click', () => host.askProject('deleteScenario', { id: scenario.id }).then(refreshScenarios));
        const row = element('div', { className: 'scenarioRow' }, name, remove,
            element('small', { textContent: `From ${dataTime(scenario.startedAt).replace(/^at /, '')}${scenario.logFileName ? ` of ${scenario.logFileName}` : ''}, run ahead ${dataClock(scenario.ranFor)}${scenario.modelChanged ? '. The model has changed since.' : '.'}` }));
        row.dataset.scenarioId = scenario.id;
        return row;
    }));
    if (!scenarios.length) $('#scenarioList').hidden = true;
}
