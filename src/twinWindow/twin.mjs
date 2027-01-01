/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The twin's own window (docs/proposals/controlRoom.md): the setup (the model, where its readings come from, and how they map to it,
// with suggestions and unit conversions proposed), then the control room: the health of the twin and its source along the top, a
// tile for every measured signal, and under them the inputs as they were received, what the twin infers of what no sensor measures,
// and the events. The setup is handed back to the project window to be kept with the project; matches confirmed
// are remembered across projects.

// First, so the window's language is set before anything below builds text (docs/proposals/i18n.md).
import '../renderer/startLanguage.mjs';
import { readDataLog } from '../dataLog.mjs';
import { defaultTolerance, latestReadingsBySignal, replayTimeStep } from '../dataLogReplay.mjs';
import { suggestSymbol } from '../csvImport.mjs';
import { describeLoggerCsv, readLoggerCsv } from '../loggerCsv.mjs';
import { readingNoise } from '../stateEstimator.mjs';
import { rememberMapping, suggestMapping } from '../signalMatching.mjs';
import { forecastLabels } from '../inputForecast.mjs';
import { alertRateOf, defaultTiming, defaultTrendSpan, medianGap, normalizeTwinSetup, timingProblem, twinSessionMapping } from '../twinSetup.mjs';
import { twinDemonstrations } from '../twinDemonstrations.mjs';
import { unitConversion } from '../units.mjs';
import { registerKinds, registerMapCells, registerMapColumns, registerMapCsv, registerOrders, registerTypes, parseRegisterMap, requestsPerMinute } from '../registerMap.mjs';
import { bacnetDeviceProblem, modbusDeviceProblem } from '../deviceCheck.mjs';
import { $, $$, cleanError, formatSpan, labelInSentence, reasonInSentence, shown, spanText, sparkline, timingText } from './common.mjs';
import { abandonRoom, addEvent, addPast, closeRoom, closeTileMenu, currentTwin, handleEvent, initRoom, modelChanged, openRoom, openTileMenu } from './room.mjs';
import { initEngineer } from './engineer.mjs';
import { followCandidates, followPicker, followSummary, openFollowDialog } from './follow.mjs';
import { followedStateIds } from '../twinSetup.mjs';
import { suggestTabs, tabsAbove } from '../twinTabs.mjs';
import { arrangeTabs } from './tabs.mjs';
import { draggableCard } from '../dragCard.mjs';
import { eventFromText } from '../twinEventText.mjs';
import { enhanceSelect } from './picker.mjs';
import { installNumberFields } from '../renderer/numberFields.mjs';
import { formatNumber, listSeparator, t } from '../i18n.mjs';
import { connectionSecurity, pushClientsSecurity } from '../connectionSecurity.mjs';
import { showConnectionMark } from '../connectionMark.mjs';

// A comma typed in a number field is a decimal point, in every language (numberFields.mjs).
installNumberFields(window);

const api = window.twin;
const confident = 0.75;

const state = {
    context: null,      // { document, projectName, projectPath, setup }
    candidates: [],     // the model's quantities a signal can map to
    source: null,       // { kind, ... } chosen in step 2
    signals: [],        // what the source offers: { id (the source's own key), name, unit, values, role }
    rows: [],           // one per signal: { signal, name, role, target, conversion, suggestion }
    log: null,          // a data log chosen or played: { content, header, observations, fileName, path, speed, logger }
    memory: {},
    follow: undefined,  // the states without a sensor chosen to be followed (live.follow), or undefined for none chosen
    tabs: undefined,    // the room's tabs as arranged in step 5 (null for one column), or undefined when not arranged here
    saved: null         // the setup as the project keeps it: its source, mapping, the twin's settings, the room's layout and record
};

// A tutorial's step, moved out of the way by dragging it; it stays where it is put while the window is open.
draggableCard($('#tutorialBanner'));

// What is pointed at here, or reached with the keyboard, glows on the project window's canvas: anything marked data-glow
// ("state:12", "parameter:40"). A moment's pause before it is said, a little longer before it is let go of.
let glowing = null;
let glowTimer = null;
function sendGlow(key) {
    if (key === glowing) return;
    glowing = key;
    clearTimeout(glowTimer);
    glowTimer = setTimeout(() => {
        const [kind, id] = key ? key.split(':') : [];
        api.askProject('glow', key ? { [kind === 'state' ? 'stateIds' : 'parameterIds']: [Number(id)] } : null).catch(() => {});
    }, key ? 60 : 250);
}
const glowOf = (target) => target?.closest?.('[data-glow]')?.dataset.glow ?? null;
document.addEventListener('pointerover', (event) => sendGlow(glowOf(event.target)));
document.addEventListener('focusin', (event) => sendGlow(glowOf(event.target)));
document.addEventListener('pickeractive', (event) => sendGlow(event.detail ?? null));
document.documentElement.addEventListener('pointerleave', () => sendGlow(null));
window.addEventListener('blur', () => sendGlow(null));

// ---- Window controls -------------------------------------------------------------------------------------------------------------
$('#minimize').addEventListener('click', () => window.windowControls.minimize());
$('#maximize').addEventListener('click', () => window.windowControls.toggleMaximize());
$('#close').addEventListener('click', () => window.windowControls.close());
// The interface size, the twin's window's own (the project window's A− and A+ leave it alone): kept on this computer.
const interfaceSizes = [0.85, 1, 1.15, 1.3, 1.5];
let interfaceSize = 1;
try { interfaceSize = interfaceSizes.includes(Number(localStorage.getItem('twinInterfaceSize'))) ? Number(localStorage.getItem('twinInterfaceSize')) : 1; } catch { /* kept for this window only */ }
function applyInterfaceSize() {
    document.documentElement.style.zoom = String(interfaceSize);
    $('#uiSmaller').disabled = interfaceSize === interfaceSizes[0];
    $('#uiLarger').disabled = interfaceSize === interfaceSizes.at(-1);
    try { localStorage.setItem('twinInterfaceSize', String(interfaceSize)); } catch { /* kept for this window only */ }
    window.dispatchEvent(new Event('resize'));
}
for (const [button, step] of [['#uiSmaller', -1], ['#uiLarger', 1]]) {
    $(button).addEventListener('click', () => {
        interfaceSize = interfaceSizes[Math.max(0, Math.min(interfaceSizes.length - 1, interfaceSizes.indexOf(interfaceSize) + step))];
        applyInterfaceSize();
    });
}
applyInterfaceSize();
// The button says what it will do, as the project window's and the example guide's do.
window.windowControls.onMaximizedChange((maximized) => {
    $('#maximize').textContent = maximized ? '❐' : '□';
    $('#maximize').ariaLabel = maximized ? t('twin.titleBar.restoreLabel') : t('twin.titleBar.maximizeLabel');
});

// ---- Step 1: the model ---------------------------------------------------------------------------------------------------------
// Above how many states and shared parameters step 1 shows counts and a search rather than every one.
const largeModel = 40;

function renderModel() {
    const { outline, projectName } = state.context;
    $('#projectName').textContent = projectName ? `· ${projectName}` : '';
    state.candidates = outline.candidates;
    const states = state.candidates.filter((candidate) => candidate.kind === 'state');
    const parameters = state.candidates.filter((candidate) => candidate.kind === 'parameter');
    const chip = (candidate) => {
        const element = document.createElement('span');
        element.className = `chip${candidate.kind === 'parameter' ? ' input' : ''}`;
        element.textContent = candidate.label.replace(/^Shared · /, '');
        if (candidate.unit) element.append(Object.assign(document.createElement('small'), { textContent: ` ${candidate.unit}` }));
        return element;
    };
    const summary = $('#modelSummary');
    summary.replaceChildren(
        Object.assign(document.createElement('span'), { className: 'hint', textContent: t('twin.setup.statesToCompare', { count: states.length }) }),
        ...states.map(chip),
        ...(parameters.length ? [Object.assign(document.createElement('span'), { className: 'hint', textContent: t('twin.setup.parametersToDrive', { count: parameters.length }) }), ...parameters.map(chip)] : [])
    );
    // A large model: its counts and a search, not a chip for every state (docs/proposals/twinFollowedStates.md, "From the user's side").
    if (state.candidates.length > largeModel) {
        const search = Object.assign(document.createElement('input'), { type: 'search', placeholder: t('twin.setup.modelSearch'), className: 'modelSearch' });
        search.setAttribute('aria-label', t('twin.setup.modelSearch'));
        const found = Object.assign(document.createElement('div'), { className: 'modelFound' });
        const show = () => {
            const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
            if (!words.length) {
                found.replaceChildren();
                return;
            }
            const matching = state.candidates.filter((candidate) => words.every((word) => `${candidate.label} ${candidate.symbol ?? ''} ${candidate.unit ?? ''} ${whereIs(candidate)}`.toLowerCase().includes(word)));
            found.replaceChildren(...matching.slice(0, 60).map(chip), ...(matching.length > 60 ? [Object.assign(document.createElement('span'), { className: 'hint', textContent: t('twin.setup.andMore', { count: matching.length - 60 }) })] : []),
                ...(matching.length ? [] : [Object.assign(document.createElement('span'), { className: 'hint', textContent: t('twin.setup.nothingMatches') })]));
        };
        search.addEventListener('input', show);
        summary.replaceChildren(Object.assign(document.createElement('p'), { className: 'modelCounts', textContent: t('twin.setup.modelCounts', { states: states.length, parameters: parameters.length }) }), search, found);
    }
    // Guidance, not a fault: a twin is often opened before its model is built (a tutorial does exactly that), so this reads as the next step.
    if (!states.length) summary.replaceChildren(Object.assign(document.createElement('p'), { className: 'status modelEmpty', textContent: t('twin.setup.noStates') }));
}

// ---- Step 2: the source --------------------------------------------------------------------------------------------------------
// Each card has a status of its own: what it last found, or why it could not. Another card chosen puts it away, with any buttons in it, and
// shows that card's (none, if it has not been used); coming back shows it again. The readings found stay the setup's until another card
// finds its own, so a card looked at by mistake loses nothing, and while another card is shown the card says whose they are.
const shownCard = () => $$('[data-form]').find((form) => !form.hidden)?.dataset.form ?? null;
const putAway = new Map();
function chooseSourceTile(kind) {
    const before = shownCard();
    for (const tile of $$('[data-source]')) tile.setAttribute('aria-pressed', String(tile.dataset.source === kind));
    $('#sourceForm').hidden = false;
    for (const form of $$('[data-form]')) form.hidden = form.dataset.form !== kind;
    if (before !== kind) {
        const status = $('#sourceStatus');
        if (before) putAway.set(before, { className: status.className, nodes: [...status.childNodes] });
        const kept = putAway.get(kind);
        putAway.delete(kind);
        status.className = kept?.className ?? 'status';
        status.replaceChildren(...(kept?.nodes ?? []));
    }
    showSourceInUse();
    refreshSourceMarks();
    if (kind === 'push') refreshPushState();
}
for (const tile of $$('[data-source]')) tile.addEventListener('click', () => chooseSourceTile(tile.dataset.source));

// `card`: the card the status is about, for a reply that comes after another card was chosen (said there, not on the card shown);
// `buttons`: what can be done about it, after the words.
function sourceStatus(text, tone = '', card = shownCard(), buttons = []) {
    const className = `status${tone ? ` ${tone}` : ''}`;
    const nodes = [document.createTextNode(text), ...buttons.flatMap((button) => [document.createTextNode(' '), button])];
    if (card && card !== shownCard()) putAway.set(card, { className, nodes });
    else {
        $('#sourceStatus').className = className;
        $('#sourceStatus').replaceChildren(...nodes);
    }
    showSourceInUse();
}
// What a card last said, shown or put away.
const cardStatusText = (card) => (card === shownCard() ? $('#sourceStatus').textContent : (putAway.get(card)?.nodes ?? []).map((node) => node.textContent).join(''));

// The readings the setup has, when they are another card's than the one shown: named, so it is plain that the mapping is still theirs.
function sourceInUseName(source) {
    if (source.kind === 'file') return state.log?.fileName ?? source.fileName ?? '';
    if (source.kind === 'push') return t('twin.setup.source.pushService');
    return source.url ?? deviceSourceLabel(source) ?? '';
}
function showSourceInUse() {
    const other = state.source && state.signals.length && state.source.kind !== shownCard();
    $('#sourceInUse').hidden = !other;
    if (other) $('#sourceInUse').textContent = t('twin.setup.source.otherInUse', { source: sourceInUseName(state.source) });
}

// A data log's signals, with their first readings to judge them by.
function offerLog(content, { fileName, path = null, speed = '600', demo = false }) {
    let log;
    let logger = null;
    try {
        log = readDataLog(content);
    } catch (error) {
        ({ log, logger } = readOtherLogger(content, fileName, cleanError(error)) ?? {});
        if (!log) return;
    }
    state.log = { content, header: log.header, observations: log.observations, fileName, path, speed, demo, logger };
    $('#fileName').textContent = demo ? t('twin.setup.source.demoFile', { fileName }) : fileName;
    state.source = { kind: 'file', fileName };
    const values = (name) => log.observations.filter((observation) => observation.signal === name && observation.quality !== 'bad').slice(0, 60).map((observation) => observation.value);
    offerSignals(log.header.signals.map((signal) => ({ id: signal.name, name: signal.name, unit: signal.unit, role: signal.role, values: values(signal.name) })));
    sourceStatus(logger
        ? t('twin.setup.source.otherLogger', { fileName, columns: log.header.signals.length, readings: log.observations.length, left: log.otherLogger })
        : log.header.source ? t('twin.setup.source.logFrom', { signals: log.header.signals.length, fileName, readings: log.observations.length, source: log.header.source })
            : t('twin.setup.source.log', { signals: log.header.signals.length, fileName, readings: log.observations.length }), 'good', 'file');
}

// Another logger's table (src/loggerCsv.mjs): its separator, decimal mark and time column found as they seem to be, and every column
// of numbers offered as a signal (its unit read from a "(unit)" or "[unit]" in its name), the mapping step saying what each is.
function readOtherLogger(content, fileName, why) {
    let described;
    try {
        described = describeLoggerCsv(content);
    } catch (error) {
        sourceStatus(t('twin.setup.source.unreadable', { fileName, why, error: cleanError(error) }), 'warning', 'file');
        return null;
    }
    if (!described.time) {
        sourceStatus(t('twin.setup.source.noTimeColumn', { fileName }), 'warning', 'file');
        return null;
    }
    const columns = described.columns.filter((column) => column.numeric && !described.time.columns.includes(column.name));
    const names = twinNames(columns.map((column) => ({ name: column.name.replace(/\s*[([].*$/, '').trim() || column.name })));
    const unitOf = (name) => { const found = /\(([^)]*)\)|\[([^\]]*)\]/.exec(name); return found?.[1] ?? found?.[2] ?? ''; };
    const base = { delimiter: described.delimiter, decimal: described.decimal, time: { columns: described.time.columns, format: described.time.format, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }, source: fileName };
    const signals = columns.map((column, index) => ({ column: column.name, name: names[index], role: 'output', unit: unitOf(column.name) }));
    try {
        const log = readLoggerCsv(content, { ...base, signals });
        const left = described.columns.length - columns.length - described.time.columns.length;
        log.header.signals = log.header.signals.map((signal) => ({ ...signal, role: undefined }));
        log.otherLogger = left > 0 ? t('twin.setup.source.wordsLeftOut', { count: left }) : '';
        return { log, logger: { base, columns: Object.fromEntries(signals.map((signal) => [signal.name, signal.column])) } };
    } catch (error) {
        sourceStatus(t('twin.setup.source.notAsItSeems', { fileName, error: cleanError(error) }), 'warning', 'file');
        return null;
    }
}

$('#fileChoose').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', async () => {
    const file = $('#fileInput').files[0];
    if (!file) return;
    offerLog(await file.text(), { fileName: file.name, path: api.liveTwin.pathForFile(file), speed: $('#fileSpeed').value });
});
$('#fileSpeed').addEventListener('change', () => { if (state.log) state.log.speed = $('#fileSpeed').value; });

// The demonstrations, one click from nothing to a twin running: the simulated rig's recording, and, with another model open, the rig's
// model opened in the project window first (the project asks about unsaved work, as opening any project does). The rig and the rig
// that drifts go straight into the control room once matched; a plant's names stay on the mapping, which is what they are there to
// show.
// The demonstration's model is open when its first room or tank is among the model's quantities.
const demoModelOpen = (variant) => state.candidates.some((candidate) => candidate.label === (twinDemonstrations[variant] ?? twinDemonstrations.steady).marker);

// The log's signals matched to the model open now, as the source's status says once its model is open.
const matchedText = () => (state.context?.projectName
    ? t('twin.setup.source.matched', { count: state.log.header.signals.length, fileName: state.log.fileName, project: state.context.projectName })
    : t('twin.setup.source.matchedModel', { count: state.log.header.signals.length, fileName: state.log.fileName }));

// A demonstration whose readings are matched goes into the control room, unless it is there to show the mapping.
function continueDemo() {
    const variant = state.demoPending;
    if (!variant || !demoModelOpen(variant)) return;
    state.demoPending = null;
    // Its model is open and the readings matched to it: the note that it was being opened goes, however the model came.
    if (state.log) sourceStatus(matchedText(), 'good', 'file');
    if (variant !== 'plant' && state.rows.some((row) => row.target && row.role === 'output')) startTwin();
}

// The title bar's More menu: the demonstrations, kept out of the setup's way since each replaces the project. While a twin runs it is
// stopped first from the room, so the item says so instead.
$('#moreMenu').addEventListener('click', (event) => {
    event.stopPropagation();
    const running = Boolean(currentTwin()?.running);
    openTileMenu($('#moreMenu'), [
        { label: t('twin.setup.demosMenu'), disabled: running, title: running ? t('twin.setup.demosStopFirst') : '', run: () => $('#demosDialog').showModal() }
    ]);
});
$('#openDemos').addEventListener('click', () => $('#demosDialog').showModal());

// A device demonstration (src/twinDemoDevices.mjs): the app starts a simulated device on this computer (the house's controller on
// BACnet, the motor's drive on Modbus TCP), and the card fills in its address as a person would, then browses its objects or reads its
// registers with the drive's register map. The device plays its recording at the demonstration's pace, so the twin times its readings
// by the device's clock (`clock`), and polls as often as the recording has readings. Says whether the device's signals were offered.
async function followDemoDevice(variant, speed) {
    const device = await api.liveTwin.startDemoDevice(variant, speed);
    if (device.kind === 'bacnet') {
        chooseSourceTile('bacnet');
        $('#bacnetAddress').value = device.address;
        $('#bacnetNetwork').value = '';
        $('#bacnetMac').value = '';
        $('#bacnetInstance').value = String(device.instance);
        $('#bacnetCov').checked = false;
        refreshSourceMarks();
        await browseBacnet();
    } else {
        chooseSourceTile('modbus');
        $('#modbusTransport').value = 'tcp';
        showModbusTransport();
        $('#modbusHost').value = device.host;
        $('#modbusPort').value = String(device.port);
        $('#modbusUnit').value = String(device.unitId);
        showModbusMap(device.map, device.mapName);
        refreshSourceMarks();
        await readModbus({ demoInterval: device.interval });
    }
    if (state.source?.kind !== device.kind) return false;
    Object.assign(state.source, { interval: device.interval, clock: device.clock });
    return true;
}

for (const button of $$('[data-demo]')) {
    button.addEventListener('click', async () => {
        if ($('#demosDialog').open) $('#demosDialog').close();
        closeTileMenu();
        // Chosen from the room of a twin that has finished, the setup is shown again: the demonstration's progress, and its model being
        // opened (or the project asking about unsaved work), are said there.
        if (!$('#room').hidden) closeRoom();
        let card;
        try {
            const variant = button.dataset.demo;
            const demo = await api.liveTwin.demo(variant);
            // The pace chosen in the dialog, or the demonstration's own: real time for the motor, fast for the slow systems.
            const pace = $('#demoPace').value;
            const speed = pace === 'own' ? (demo.speed ?? '600') : pace;
            state.demoPending = variant;
            // The card the demonstration uses, which its progress is said on.
            card = twinDemonstrations[variant]?.device ?? 'file';
            if (twinDemonstrations[variant]?.device) {
                // A device demonstration: its simulated device started here, and followed with the real steps.
                if (!(await followDemoDevice(variant, speed))) {
                    state.demoPending = null;
                    return;
                }
            } else {
                chooseSourceTile('file');
                if ([...$('#fileSpeed').options].some((option) => option.value === speed)) $('#fileSpeed').value = speed;
                offerLog(demo.log.content, { fileName: demo.log.fileName, speed, demo: true });
            }
            // The person's own project with the demonstration's model (saved as theirs): the readings are matched to it, as it is.
            if (demoModelOpen(variant) && !state.context?.demonstration) {
                continueDemo();
                return;
            }
            // Otherwise its model is opened in the project window as it ships, and the readings matched to it when it comes: even when
            // the demonstration's model is open already, since a take before may have changed it (a refit kept in the model), and the
            // next take would start partly fixed. Should the project decline (unsaved work kept), the button does it again, or it
            // carries on with the model as it is.
            const whose = (twinDemonstrations[variant] ?? twinDemonstrations.steady).whose;
            const open = Object.assign(document.createElement('button'), { type: 'button', textContent: t('twin.setup.demo.openModel', { whose }) });
            open.addEventListener('click', () => api.openDemoModel(variant));
            if (demoModelOpen(variant)) {
                const asItIs = Object.assign(document.createElement('button'), { type: 'button', textContent: t('twin.setup.demo.asItIs') });
                asItIs.addEventListener('click', () => continueDemo());
                sourceStatus(t('twin.setup.demo.reopening', { whose }), 'warning', card, [open, asItIs]);
            } else {
                sourceStatus(t('twin.setup.demo.opening', { whose }), 'warning', card, [open]);
            }
            await api.openDemoModel(variant);
        } catch (error) {
            state.demoPending = null;
            sourceStatus(t('twin.setup.demo.failed', { error: cleanError(error) }), 'warning', card);
        }
    });
}

// Each card's protection (docs/proposals/connectionSecurity.md), under the address or security choice, kept as they are edited, before
// Connect: an MQTT broker by its scheme and reach, and by the TLS it agreed once listened to; an OPC UA server by its security mode;
// a Modbus or BACnet device has the plain note, since neither protocol has encryption, except on this computer or a serial line.
const brokerTlsHeard = { url: null, tls: null };
function refreshSourceMarks() {
    const mqttUrl = $('#mqttUrl').value.trim();
    showConnectionMark($('#mqttSecurityMark'), connectionSecurity({ kind: 'mqtt', address: mqttUrl, tls: brokerTlsHeard.url === mqttUrl ? brokerTlsHeard.tls : undefined }), t);
    showConnectionMark($('#opcuaSecurityMark'), connectionSecurity({ kind: 'opcua', address: $('#opcuaUrl').value.trim(), security: $('#opcuaSecurity').value }), t);
    showConnectionMark($('#bacnetSecurityMark'), connectionSecurity({ kind: 'bacnet', address: $('#bacnetAddress').value.trim() }), t);
    showConnectionMark($('#modbusSecurityMark'), connectionSecurity({ kind: 'modbus', address: $('#modbusHost').value.trim(), transport: $('#modbusTransport').value }), t);
}
for (const selector of ['#mqttUrl', '#opcuaUrl', '#bacnetAddress', '#modbusHost', '#opcuaSecurity', '#modbusTransport']) {
    for (const type of ['input', 'change']) $(selector).addEventListener(type, refreshSourceMarks);
}

$('#mqttListen').addEventListener('click', async () => {
    const url = $('#mqttUrl').value.trim();
    sourceStatus(t('twin.setup.source.listening', { url }), '', 'mqtt');
    try {
        const { topics: heard, tls } = await api.liveTwin.listen(url, 3);
        Object.assign(brokerTlsHeard, { url, tls });
        refreshSourceMarks();
        state.source = { kind: 'mqtt', url };
        state.log = null;
        offerSignals(heard.filter((topic) => topic.numeric).map((topic) => ({ id: topic.topic, name: topic.topic, unit: '', values: [topic.value] })));
        sourceStatus(heard.length ? t('twin.setup.source.heard', { count: heard.length, words: String(heard.some((topic) => !topic.numeric)) }) : t('twin.setup.source.heardNothing'), heard.length ? 'good' : 'warning', 'mqtt');
    } catch (error) {
        // Said in full by the source when it is about reaching the broker (it names the address); else what went wrong in listening.
        sourceStatus(cleanError(error).includes(url) ? cleanError(error) : t('twin.setup.source.listenFailed', { url, error: cleanError(error) }), 'warning', 'mqtt');
    }
});

async function browseOpcUa(trustServer = false) {
    const url = $('#opcuaUrl').value.trim();
    const security = $('#opcuaSecurity').value;
    sourceStatus(t('twin.setup.source.browsing', { url }), '', 'opcua');
    try {
        const answer = await api.liveTwin.browseOpcUa(url, security, trustServer);
        if (answer.untrusted) {
            sourceStatus(answer.message, 'warning', 'opcua');
            if (window.confirm(`${answer.message}\n\n${t('twin.setup.source.trustCertificate')}`)) return browseOpcUa(true);
            return;
        }
        state.source = { kind: 'opcua', url, security, trustServer };
        state.log = null;
        offerSignals(answer.tags.filter((tag) => tag.numeric).map((tag) => ({ id: tag.nodeId, name: tag.path, unit: tag.unit, range: tag.range, values: tag.value === null ? [] : [Number(tag.value)] })));
        sourceStatus(t('twin.setup.source.foundTags', { count: answer.tags.length }), 'good', 'opcua');
    } catch (error) {
        sourceStatus(cleanError(error).includes(url) ? cleanError(error) : t('twin.setup.source.browseFailed', { url, error: cleanError(error) }), 'warning', 'opcua');
    }
}
$('#opcuaBrowse').addEventListener('click', () => browseOpcUa(false));

// A BACnet device (docs/proposals/bacnetAndModbus.md): "Browse the objects" is OPC UA's "Browse the tags", the objects offered with the
// names, units and values the device gives. A device behind a router is reached by its network number and its address on that network,
// and read every thirty seconds by default, since that network is slow.
// A number field as typed: null when empty, else the number (NaN if it is none), which deviceCheck.mjs says is wrong rather than replaced.
const typedNumber = (selector) => ($(selector).value.trim() === '' ? null : Number($(selector).value));
const bacnetDevice = () => {
    const instance = typedNumber('#bacnetInstance');
    return { address: $('#bacnetAddress').value.trim(), network: typedNumber('#bacnetNetwork'), mac: $('#bacnetMac').value.trim(), ...(instance === null ? {} : { instance }) };
};
let bacnetIntervalChosen = false;
$('#bacnetInterval').addEventListener('change', () => {
    bacnetIntervalChosen = true;
    if (state.source?.kind === 'bacnet') state.source.interval = Number($('#bacnetInterval').value);
});
$('#bacnetNetwork').addEventListener('input', () => { if (!bacnetIntervalChosen) $('#bacnetInterval').value = bacnetDevice().network ? '30000' : '10000'; });
async function browseBacnet({ keep = false } = {}) {
    const device = bacnetDevice();
    const problem = bacnetDeviceProblem(device);
    if (problem) {
        sourceStatus(problem, 'warning', 'bacnet');
        return;
    }
    sourceStatus(t('twin.setup.source.browsing', { url: device.address }), '', 'bacnet');
    try {
        const answer = await api.liveTwin.browseBacnet(device);
        // The instance the device gave, kept so the twin need not ask again.
        if (Number.isInteger(answer.device.instance)) $('#bacnetInstance').value = String(answer.device.instance);
        state.source = { kind: 'bacnet', address: device.address, network: device.network, mac: device.network ? device.mac : '', instance: answer.device.instance ?? null, interval: Number($('#bacnetInterval').value), cov: $('#bacnetCov').checked };
        state.log = null;
        offerSignals(answer.objects.filter((object) => object.numeric).map((object) => ({ id: object.id, name: object.name, unit: object.unit, values: object.value === null ? [] : [object.value] })), { keep });
        sourceStatus(t('twin.setup.source.foundObjects', { count: answer.objects.length, device: answer.device.name || device.address }), 'good', 'bacnet');
    } catch (error) {
        sourceStatus(cleanError(error).includes(device.address) ? cleanError(error) : t('twin.setup.source.browseFailed', { url: device.address, error: cleanError(error) }), 'warning', 'bacnet');
    }
}
$('#bacnetBrowse').addEventListener('click', () => browseBacnet());
$('#bacnetCov').addEventListener('change', () => { if (state.source?.kind === 'bacnet') state.source.cov = $('#bacnetCov').checked; });

// "Find devices": a Who-Is only when pressed, and each device that answers offered to choose, which fills in its address and route.
let bacnetFound = [];
$('#bacnetFind').addEventListener('click', async () => {
    const number = (selector) => { const value = Number($(selector).value); return $(selector).value !== '' && Number.isInteger(value) ? value : undefined; };
    const options = { lowLimit: number('#bacnetLowLimit'), highLimit: number('#bacnetHighLimit'), bbmd: $('#bacnetBbmd').value.trim() };
    sourceStatus(t('twin.setup.source.findingDevices'), '', 'bacnet');
    try {
        bacnetFound = await api.liveTwin.findBacnet(options);
        const list = $('#bacnetFound');
        list.replaceChildren(...bacnetFound.map((device, index) => new Option(t('twin.setup.bacnetFoundDevice', { name: device.name || String(device.instance), instance: String(device.instance), address: device.network ? `${device.address} · ${device.network}/${device.mac}` : device.address }), String(index)))); // i18n-ignore: an address and a route
        list.hidden = bacnetFound.length === 0;
        if (bacnetFound.length) chooseFoundBacnet(0);
        sourceStatus(t('twin.setup.source.foundDevices', { count: bacnetFound.length }), bacnetFound.length ? 'good' : 'warning', 'bacnet');
    } catch (error) {
        sourceStatus(cleanError(error), 'warning', 'bacnet');
    }
});
function chooseFoundBacnet(index) {
    const device = bacnetFound[index];
    if (!device) return;
    $('#bacnetAddress').value = device.address;
    refreshSourceMarks();
    $('#bacnetNetwork').value = device.network ? String(device.network) : '';
    $('#bacnetMac').value = device.mac ?? '';
    $('#bacnetInstance').value = String(device.instance);
    if (device.network) $('[data-form="bacnet"] > .bacnetRoute').open = true;
    if (!bacnetIntervalChosen) $('#bacnetInterval').value = device.network ? '30000' : '10000';
}
$('#bacnetFound').addEventListener('change', () => chooseFoundBacnet(Number($('#bacnetFound').value)));

// A Modbus device (docs/proposals/bacnetAndModbus.md): its one step of its own is the register map, a CSV written from the device's
// manual, since the device cannot say what it has. "Read the registers" is then what MQTT's "Listen" and OPC UA's "Browse" are: every
// row read once, each signal offered with the number the device returns now, so a wrong address or word order is seen before mapping.
const modbusMap = { text: '', name: '' };
// Over the network (TCP), or on a serial line (RTU): its port, speed and format as the trade writes it (8N1: 8 data bits, no parity, 1
// stop bit). A serial line is offered where the app may open a serial port; where it may not (a Snap, the Flatpak), the card says why.
const rtuChosen = () => $('#modbusTransport').value === 'rtu';
const modbusDevice = () => {
    const unitId = typedNumber('#modbusUnit');
    if (!rtuChosen()) return { host: $('#modbusHost').value.trim(), port: typedNumber('#modbusPort'), unitId, maxRegisters: 125 };
    const [dataBits, parity, stopBits] = $('#modbusFormat').value.split('');
    return { transport: 'rtu', path: $('#modbusSerialPort').value, baudRate: Number($('#modbusBaud').value), dataBits: Number(dataBits), parity: { N: 'none', E: 'even', O: 'odd' }[parity], stopBits: Number(stopBits), unitId, maxRegisters: 125 };
};
const modbusAddress = (device) => (device.transport === 'rtu' ? device.path : `${device.host}:${device.port}`); // i18n-ignore: an address
let serialLoaded = null;
async function loadSerialPorts(chosen = $('#modbusSerialPort').value) {
    const answer = await api.liveTwin.serialPorts();
    const note = $('#modbusSerialNote');
    const list = $('#modbusSerialPort');
    list.replaceChildren(...answer.ports.map((port) => new Option(port.manufacturer ? `${port.path} (${port.manufacturer})` : port.path, port.path))); // i18n-ignore: a device's path and its maker's name
    if (chosen && !answer.ports.some((port) => port.path === chosen)) list.prepend(new Option(chosen, chosen));
    if (chosen) list.value = chosen;
    note.textContent = !answer.available ? t(`twin.setup.serialUnavailable.${answer.reason}`) : answer.ports.length ? '' : t('twin.setup.noSerialPorts');
    note.hidden = rtuChosen() ? !note.textContent : true;
    $('#modbusRead').disabled = rtuChosen() && !answer.available;
    serialLoaded = answer;
}
function showModbusTransport() {
    for (const element of $$('.modbusTcp')) element.hidden = rtuChosen();
    for (const element of $$('.modbusRtu')) element.hidden = !rtuChosen();
    if (rtuChosen()) loadSerialPorts();
    else { $('#modbusSerialNote').hidden = true; $('#modbusRead').disabled = false; }
}
$('#modbusTransport').addEventListener('change', showModbusTransport);
$('#modbusRefreshPorts').addEventListener('click', () => loadSerialPorts());
function showModbusMap(text, name) {
    modbusMap.text = text;
    modbusMap.name = name;
    $('#modbusMapName').textContent = name || t('twin.setup.modbusNoMap');
    $('#modbusEditMap').hidden = false;
}
$('#modbusChooseMap').addEventListener('click', () => $('#modbusMapInput').click());
$('#modbusMapInput').addEventListener('change', async () => {
    const file = $('#modbusMapInput').files[0];
    if (!file) return;
    showModbusMap(await file.text(), file.name);
    $('#modbusMapInput').value = '';
    const { problems, notes } = parseRegisterMap(modbusMap.text);
    if (problems.length || notes.length) sourceStatus(t('twin.setup.source.mapProblems', { count: problems.length + notes.length, first: (problems[0] ?? notes[0]).message }), 'warning', 'modbus');
});
$('#modbusInterval').addEventListener('change', () => { if (state.source?.kind === 'modbus') state.source.interval = Number($('#modbusInterval').value); });

// `demoInterval`: a demonstration's device, read as often as its recording has readings rather than at the card's choice, which the
// traffic it states says.
async function readModbus({ keep = false, demoInterval = null } = {}) {
    const device = modbusDevice();
    const problem = modbusDeviceProblem(device);
    if (problem) {
        sourceStatus(problem, 'warning', 'modbus');
        return;
    }
    if (!modbusMap.text.trim()) {
        sourceStatus(t('twin.setup.source.noMap'), 'warning', 'modbus');
        return;
    }
    const address = modbusAddress(device);
    sourceStatus(t('twin.setup.source.readingRegisters', { address }), '', 'modbus');
    try {
        const answer = await api.liveTwin.readModbus(device, modbusMap.text);
        const interval = demoInterval ?? Number($('#modbusInterval').value);
        const clock = keep && demoInterval ? state.source?.clock : undefined;
        state.source = { kind: 'modbus', transport: device.transport ?? 'tcp', ...device, interval, map: modbusMap.text, mapName: modbusMap.name, ...(clock ? { clock } : {}) };
        state.log = null;
        state.modbusRead = new Map(answer.rows.map((row) => [row.name, row]));
        offerSignals(answer.rows.map((row) => ({ id: row.name, name: row.name, unit: row.unit, values: row.value === null ? [] : [row.value] })), { keep });
        const failed = answer.rows.filter((row) => row.problem).length;
        const doubts = [...answer.problems, ...answer.notes];
        const parsed = parseRegisterMap(modbusMap.text).rows;
        const text = [
            t('twin.setup.source.readRegisters', { count: answer.rows.length, failed }),
            doubts.length ? t('twin.setup.source.mapProblems', { count: doubts.length, first: doubts[0].message }) : '',
            demoInterval ? t('twin.setup.source.demoTraffic', { interval: formatNumber(demoInterval), requests: requestsPerMinute(parsed, interval) }) : t('twin.setup.source.traffic', { requests: requestsPerMinute(parsed, interval) })
        ].filter(Boolean).join(' ');
        sourceStatus(text, failed || doubts.length ? 'warning' : 'good', 'modbus');
    } catch (error) {
        sourceStatus(cleanError(error).includes(device.host ?? device.path) ? cleanError(error) : t('twin.setup.source.readFailed', { address, error: cleanError(error) }), 'warning', 'modbus');
    }
}
$('#modbusRead').addEventListener('click', () => readModbus());

// The map as a table, a row a register: each cell editable, each row read once against the device ("Now"), rows added and removed.
// Done keeps the map with the setup and reads the registers again, keeping what was mapped; Save as CSV writes it where chosen.
const mapChoices = { kind: registerKinds, type: ['', ...registerTypes], order: ['', ...registerOrders], counter: ['', 'yes', 'no'] };
function mapRowElement(cells) {
    const tr = document.createElement('tr');
    for (const column of registerMapColumns) {
        const td = Object.assign(document.createElement('td'), { className: column });
        const input = mapChoices[column] ? document.createElement('select') : Object.assign(document.createElement('input'), { type: 'text', spellcheck: false });
        if (mapChoices[column]) for (const value of new Set([...mapChoices[column], cells[column] ?? ''])) input.append(new Option(value, value));
        input.value = cells[column] ?? '';
        input.dataset.column = column;
        td.append(input);
        tr.append(td);
    }
    const now = Object.assign(document.createElement('td'), { className: 'now', textContent: t('twin.setup.mapEditor.notRead') });
    const read = Object.assign(document.createElement('button'), { type: 'button', textContent: t('twin.setup.mapEditor.readOnce') });
    const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'linkButton', textContent: t('twin.setup.mapEditor.remove') });
    read.addEventListener('click', async () => {
        const row = mapRowCells(tr);
        const one = registerMapCsv([row]);
        const { problems, notes } = parseRegisterMap(one);
        now.classList.remove('bad');
        if (problems.length) { now.textContent = problems[0].message; now.classList.add('bad'); return; }
        const device = modbusDevice();
        const deviceProblem = modbusDeviceProblem(device);
        if (deviceProblem) { now.textContent = deviceProblem; now.classList.add('bad'); return; }
        // A note (an address that looks counted from one) is said with whatever the read gave, a failure most of all, since it is then
        // the likeliest reason.
        const withNote = (text) => `${text}${notes.length ? ` · ${notes[0].message}` : ''}`;
        now.textContent = '…';
        try {
            const answer = await api.liveTwin.readModbus(device, one);
            const result = answer.rows[0];
            now.textContent = withNote(result.problem ?? `${shown(result.value)}${result.unit ? ` ${result.unit}` : ''}${result.quality === 'bad' ? ` (${result.raw})` : ''}`);
            now.classList.toggle('bad', Boolean(result.problem) || result.quality === 'bad' || notes.length > 0);
        } catch (error) {
            now.textContent = withNote(cleanError(error));
            now.classList.add('bad');
        }
    });
    remove.addEventListener('click', () => tr.remove());
    const actions = Object.assign(document.createElement('td'), { className: 'actions' });
    actions.append(read, ' ', remove);
    tr.append(now, actions);
    const known = state.modbusRead?.get(cells.name);
    if (known) now.textContent = known.problem ?? `${shown(known.value)}${known.unit ? ` ${known.unit}` : ''}`;
    return tr;
}
const mapRowCells = (tr) => Object.fromEntries([...tr.querySelectorAll('[data-column]')].map((input) => [input.dataset.column, input.value.trim()]));
function openMapEditor() {
    const table = $('#mapTable');
    table.replaceChildren();
    const head = document.createElement('tr');
    for (const column of [...registerMapColumns, 'now', '']) head.append(Object.assign(document.createElement('th'), { textContent: column === 'now' ? t('twin.setup.mapEditor.now') : column }));
    table.append(head, ...registerMapCells(modbusMap.text).map(mapRowElement));
    $('#mapStatus').textContent = '';
    $('#mapDialog').showModal();
}
const editedMap = () => registerMapCsv([...$('#mapTable').querySelectorAll('tr')].slice(1).map(mapRowCells));
$('#modbusEditMap').addEventListener('click', openMapEditor);
$('#mapAddRow').addEventListener('click', () => $('#mapTable').append(mapRowElement({ kind: 'holding' })));
$('#mapSaveAs').addEventListener('click', async () => {
    const name = await api.liveTwin.saveRegisterMap(editedMap(), modbusMap.name);
    if (name) { modbusMap.name = name; $('#modbusMapName').textContent = name; }
});
// Done with a row the map cannot read says which first, once: Done again keeps the map as it is, the row kept to be put right later.
let mapWarnedFor = null;
$('#mapDone').addEventListener('click', (event) => {
    const text = editedMap();
    const { problems } = parseRegisterMap(text);
    if (!problems.length || mapWarnedFor === text) return;
    event.preventDefault();
    mapWarnedFor = text;
    $('#mapStatus').textContent = t('twin.setup.mapEditor.rowProblem', { row: String(problems[0].line - 1), problem: problems[0].message });
});
$('#mapDialog').addEventListener('close', () => {
    mapWarnedFor = null;
    if ($('#mapDialog').returnValue !== 'done') return;
    showModbusMap(editedMap(), modbusMap.name);
    // A demonstration's map edited: read again at its pace and by its clock.
    if (state.source?.kind === 'modbus') readModbus({ keep: true, demoInterval: state.source.clock ? state.source.interval : null });
});

// The push service as the card shows it, with the clients that agreed older encryption (docs/proposals/connectionSecurity.md), kept
// current every two seconds while the card is shown, as a script connects or goes.
async function refreshPushState() {
    const service = await api.pushService.state();
    $('#pushState').textContent = service.listening ? t('twin.setup.source.pushListening', { encrypted: String(Boolean(service.encrypted)) }) : t('twin.setup.source.pushNotListening');
    showConnectionMark($('#pushSecurityMark'), service.listening ? pushClientsSecurity(service.olderTls ?? []) : null, t);
}
setInterval(() => { if (shownCard() === 'push' && !$('#setup').hidden && !document.hidden) refreshPushState().catch(() => {}); }, 2000);
$('#pushConnections').addEventListener('click', () => api.openConnections());
$('#pushRefresh').addEventListener('click', async () => {
    const keys = (await api.pushService.keys()).filter((key) => !key.revoked);
    const names = [...new Set(keys.flatMap((key) => key.signals))];
    state.source = { kind: 'push' };
    state.log = null;
    offerSignals(names.map((name) => ({ id: name, name, unit: '', values: [] })));
    sourceStatus(names.length ? t('twin.setup.source.pushSignals', { count: names.length }) : t('twin.setup.source.noKeys'), names.length ? 'good' : 'warning', 'push');
});

// ---- Step 3: the mapping -------------------------------------------------------------------------------------------------------
// A name the twin can use for a signal (an identifier), unique among them.
function twinNames(signals) {
    const used = new Set();
    return signals.map((signal) => {
        let name = /^[A-Za-z][A-Za-z0-9_]*$/.test(signal.name) ? signal.name : suggestSymbol(signal.name) || 'signal';
        if (!/^[A-Za-z]/.test(name)) name = `s${name}`;
        let unique = name;
        for (let index = 2; used.has(unique); index += 1) unique = `${name}${index}`;
        used.add(unique);
        return unique;
    });
}

// `keep`: the same readings offered again for the same project (its model changed, or it was sent again): each reading keeps its row and
// what was chosen in it, its quantity looked up in the model as it is now (none if it is gone), so a choice made by hand is not put back
// to the suggestion, and a picker open on a row still chooses for it.
function offerSignals(signals, { keep = false } = {}) {
    const before = keep ? new Map(state.rows.map((row) => [row.signal.id, row])) : new Map();
    state.signals = signals;
    const suggestions = suggestMapping(signals, state.context.outline, { memory: state.memory });
    const names = twinNames(signals);
    const saved = state.saved?.source?.kind === state.source.kind ? state.saved.mapping : [];
    state.rows = signals.map((signal, index) => {
        const suggestion = suggestions[index];
        const row = before.get(signal.id);
        if (row) {
            const target = row.target ? state.candidates.find((candidate) => candidate.kind === row.target.kind && candidate.id === row.target.id) ?? null : null;
            return Object.assign(row, { signal, name: names[index], suggestion, target, conversion: target ? row.conversion : null, role: row.target && !target ? null : row.role });
        }
        // A recording this twin made comes back with the mapping it was made with: its signals carry the twin's names.
        const carried = state.carry?.get(signal.id);
        if (carried) return { signal, name: names[index], role: carried.role, target: carried.target, conversion: carried.conversion, suggestion, kept: true };
        const kept = saved.find((entry) => entry.source === signal.id);
        if (kept) {
            const target = kept.target ? state.candidates.find((candidate) => candidate.kind === kept.target.kind && candidate.id === kept.target.id) : null;
            return { signal, name: names[index], role: target ? kept.role : null, target: target ?? null, conversion: kept.conversion, suggestion, kept: true };
        }
        const apply = suggestion.target && suggestion.confidence >= confident;
        return {
            signal, name: names[index], suggestion,
            role: apply ? suggestion.role : null,
            target: apply ? state.candidates.find((candidate) => candidate.kind === suggestion.target.kind && candidate.id === suggestion.target.id) : null,
            conversion: apply ? suggestion.conversion : null
        };
    });
    state.carry = null;
    $('#stepMapping').hidden = false;
    $('#stepFollow').hidden = false;
    renderRows();
    $('#stepMapping').scrollIntoView({ behavior: 'smooth', block: 'start' });
}


function conversionFor(row, target) {
    if (!target || !row.signal.unit || !target.unit) return null;
    const found = unitConversion(row.signal.unit, target.unit);
    return found.error || found.identity ? null : { scale: found.scale, offset: found.offset, from: found.from, to: found.to, note: found.note ?? null };
}

// The subsystems a state's node is in, by name, for the follow list's headings ('' at the top level).
const subsystemsOf = (candidate) => whereIs(candidate).split(' › ').slice(0, -1).join(' › ');

// Where a model quantity is, for the picker's groups: a state under its subsystems and node, a shared parameter under Shared parameters.
function whereIs(candidate) {
    if (candidate.kind !== 'state') return t('twin.setup.sharedParameters');
    const place = placeOf(candidate.id);
    return [...(place?.path ?? []), place?.node ?? t('twin.setup.model')].join(' › ');
}
// A state's node and subsystems, from the outline (src/twinOutline.mjs), looked up by its id.
let places = { outline: null, byId: new Map() };
function placeOf(stateId) {
    const { outline } = state.context;
    if (places.outline !== outline) places = { outline, byId: new Map(outline.states.map((entry) => [entry.id, entry])) };
    return places.byId.get(stateId);
}

// ---- The steps on the left (as Settings lists its pages) -----------------------------------------------------------------------------
function renderSteps() {
    const said = {
        stepModel: () => {
            const states = state.candidates.filter((candidate) => candidate.kind === 'state').length;
            const parameters = state.candidates.length - states;
            return [true, t('twin.setup.stepModelSaid', { states, parameters })];
        },
        stepSource: () => [Boolean(state.source && state.signals.length), state.source ? (cardStatusText(state.source.kind) || t('twin.setup.chosen')) : t('twin.setup.notChosen')],
        stepMapping: () => [!$('#openRoom').disabled, $('#mappingCount').textContent],
        stepFollow: () => [!$('#stepFollow').hidden, $('#followSummary').textContent],
        stepTabs: () => [!$('#stepTabs').hidden, $('#tabsSummary').textContent]
    };
    for (const button of document.querySelectorAll('#setupSteps button')) {
        const step = document.getElementById(button.dataset.step);
        const [done, text] = state.context ? said[button.dataset.step]() : [false, ''];
        button.disabled = step.hidden;
        // Tabs are a step only for a room of many signals (or one already arranged): listed only then.
        button.hidden = button.dataset.step === 'stepTabs' && step.hidden;
        button.classList.toggle('done', done && !step.hidden);
        button.querySelector('small').textContent = step.hidden ? '' : text;
    }
    markCurrentStep();
}
for (const button of document.querySelectorAll('#setupSteps button')) {
    button.addEventListener('click', () => {
        const setup = document.getElementById('setup');
        const step = document.getElementById(button.dataset.step);
        chosenStep = button.dataset.step;
        markCurrentStep();
        const before = setup.scrollTop;
        step.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // A page that cannot scroll there (the step is in view already) ends no scroll: it is let go of at once.
        requestAnimationFrame(() => { if (setup.scrollTop === before) chosenStep = null; });
    });
}
// The step being read is marked: the one at a reading line that goes down the page as it is scrolled, from its top when the page is at its
// top to its foot when it is at its end. So every step is marked for a share of the scrolling as long as it is, none is passed over, and
// the last is marked at the end however short it is. A step chosen on the left stays marked while the page scrolls to it.
let chosenStep = null;
function markCurrentStep() {
    const setup = document.getElementById('setup');
    const shownSteps = [...document.querySelectorAll('#setup > .step')].filter((step) => !step.hidden);
    if (!shownSteps.length) return;
    let current = chosenStep && !document.getElementById(chosenStep)?.hidden ? document.getElementById(chosenStep) : null;
    if (!current) {
        const view = setup.getBoundingClientRect();
        const range = setup.scrollHeight - setup.clientHeight;
        const line = range > 0 ? (setup.scrollTop / range) * setup.scrollHeight : setup.scrollTop + 0.35 * setup.clientHeight;
        const topOf = (step) => step.getBoundingClientRect().top - view.top + setup.scrollTop;
        current = shownSteps.filter((step) => topOf(step) <= line + 1).at(-1) ?? shownSteps[0];
    }
    for (const button of document.querySelectorAll('#setupSteps button')) button.classList.toggle('current', button.dataset.step === current.id);
}
let markPending = false;
document.getElementById('setup').addEventListener('scroll', () => {
    if (markPending) return;
    markPending = true;
    requestAnimationFrame(() => {
        markPending = false;
        markCurrentStep();
    });
}, { passive: true });
// Once the page has come to rest, what is in view is marked again.
document.getElementById('setup').addEventListener('scrollend', () => {
    chosenStep = null;
    markCurrentStep();
});
// Said again whenever the steps change (a step shown, a signal mapped, a summary rewritten), at most once a frame.
let stepsPending = false;
new MutationObserver((mutations) => {
    // (What renderSteps itself writes is left alone, or it would say them again every frame.)
    if (stepsPending || mutations.every((mutation) => mutation.target.closest?.('#setupSteps') ?? mutation.target.parentElement?.closest('#setupSteps'))) return;
    stepsPending = true;
    requestAnimationFrame(() => {
        stepsPending = false;
        renderSteps();
    });
}).observe(document.getElementById('setup'), { subtree: true, attributes: true, attributeFilter: ['hidden', 'disabled'], childList: true, characterData: true });

// Pick on the canvas (renderer.mjs, startTwinPick): the states chosen there, or null when it was cancelled.
const pickOnCanvas = (candidates, chosen) => api.askProject('pickStates', { candidates, chosen });

// ---- Step 4: what else to follow (follow.mjs) ---------------------------------------------------------------------------------------
function renderFollow() {
    const candidates = followCandidates(state.context.outline, state.candidates, state.rows, subsystemsOf);
    $('#followSummary').textContent = followSummary(candidates, state.follow);
    $('#followChange').hidden = !candidates.length;
    if ($('#followPicker').hidden) return;
    const chosen = new Set(followedStateIds(candidates.map((candidate) => candidate.id), state.follow));
    followPicker({ search: $('#followSearch'), rows: $('#followRows'), count: $('#followCount'), all: $('#followAll'), none: $('#followNone'), canvas: $('#followOnCanvas') }, {
        candidates, chosen, pickOnCanvas,
        onChange: () => {
            state.follow = candidates.map((candidate) => candidate.id).filter((id) => chosen.has(id));
            $('#followSummary').textContent = followSummary(candidates, state.follow);
        }
    });
}
$('#followChange').addEventListener('click', () => {
    $('#followPicker').hidden = !$('#followPicker').hidden;
    $('#followChange').textContent = $('#followPicker').hidden ? t('twin.setup.followChange') : t('twin.setup.hideList'); // i18n-ignore: from t()
    renderFollow();
});
// While the twin runs: the engine starts again from the latest move with the states chosen, and the choice is kept with the setup.
// From a strip's Follow more here, narrowed to its node's states (`stateId`, the strip's state): what may be followed there.
function followNear(stateId) {
    const nodeId = placeOf(stateId)?.nodeId;
    const near = state.context.outline.states.filter((entry) => entry.nodeId === nodeId).map((entry) => entry.id);
    const candidates = followCandidates(state.context.outline, state.candidates, state.rows, subsystemsOf);
    return { name: placeOf(stateId)?.node ?? t('twin.setup.theNode'), ids: candidates.filter((candidate) => near.includes(candidate.id)).map((candidate) => candidate.id) };
}
function openRoomFollow(near = null) {
    openFollowDialog({
        candidates: followCandidates(state.context.outline, state.candidates, state.rows, subsystemsOf), follow: state.follow, pickOnCanvas, near,
        apply: async (ids) => {
            // A state followed only now is drawn from before: its past, a point a move, from the moves the session holds.
            if (currentTwin()?.running) addPast((await api.liveTwin.setFollow(ids))?.past ?? {});
            state.follow = ids;
            await saveSetup(currentSetup());
            addEvent('info', t('twin.setup.followChanged'), followSummary(followCandidates(state.context.outline, state.candidates, state.rows, subsystemsOf), ids));
        }
    });
}
$('#inferredChange').addEventListener('click', () => openRoomFollow());

function renderRows() {
    const filter = $('#mappingSearch').value.trim().toLowerCase();
    const container = $('#mappingRows');
    container.replaceChildren(...state.rows.filter((row) => !filter || row.signal.name.toLowerCase().includes(filter)).map((row) => {
        const element = document.createElement('div');
        const { suggestion } = row;
        const usingSuggestion = row.target && suggestion.target && row.target.kind === suggestion.target.kind && row.target.id === suggestion.target.id;
        element.className = `mappingRow ${!row.target ? 'unused' : usingSuggestion && suggestion.confidence >= confident || row.kept ? 'confident' : 'check'}`;
        element.dataset.signal = row.signal.id;
        if (row.target) element.dataset.glow = `${row.target.kind}:${row.target.id}`;
        element.setAttribute('role', 'row');
        // The signal: its name, unit, latest value and its course.
        const signal = document.createElement('div');
        signal.className = 'signal';
        signal.append(Object.assign(document.createElement('strong'), { textContent: row.signal.name }),
            Object.assign(document.createElement('small'), { textContent: `${shown(row.signal.values?.at(-1))}${row.signal.unit ? ` ${row.signal.unit}` : ''}${row.signal.range ? t('twin.setup.mapping.range', { low: shown(row.signal.range.low), high: shown(row.signal.range.high) }) : ''}${row.signal.role ? t('twin.setup.mapping.declared', { role: row.signal.role }) : ''}` }),
            sparkline(row.signal.values ?? []));
        // Its role.
        const role = document.createElement('select');
        role.dataset.field = 'role';
        role.setAttribute('aria-label', t('twin.setup.mapping.roleLabel', { name: row.signal.name }));
        role.append(new Option(t('twin.setup.mapping.notUsed'), ''), new Option(t('twin.room.input'), 'input'), new Option(t('twin.room.measured'), 'output'));
        role.value = row.role ?? '';
        role.addEventListener('change', () => {
            row.role = role.value || null;
            if (!row.role || (row.target && row.target.role !== row.role)) {
                row.target = null;
                row.conversion = null;
            }
            renderRows();
        });
        // What it maps to: the model's quantities for its role, the suggestion's alternatives first.
        const target = document.createElement('select');
        target.dataset.field = 'target';
        target.setAttribute('aria-label', t('twin.setup.mapping.targetLabel', { name: row.signal.name }));
        target.disabled = !row.role;
        target.append(new Option(row.role ? t('twin.setup.followChange') : '—', ''));
        for (const candidate of state.candidates.filter((item) => item.role === row.role)) {
            target.append(new Option(`${candidate.label.replace(/^Shared · /, '')}${candidate.unit ? ` (${candidate.unit})` : ''}`, `${candidate.kind}:${candidate.id}`));
        }
        target.value = row.target ? `${row.target.kind}:${row.target.id}` : '';
        target.addEventListener('change', () => {
            const [kind, id] = target.value.split(':');
            row.target = state.candidates.find((candidate) => candidate.kind === kind && candidate.id === Number(id)) ?? null;
            row.conversion = conversionFor(row, row.target);
            renderRows();
        });
        // The unit conversion: proposed, editable.
        const conversion = document.createElement('div');
        conversion.className = 'conversion';
        const unitCheck = row.target && row.signal.unit && row.target.unit ? unitConversion(row.signal.unit, row.target.unit) : null;
        if (!row.target) {
            conversion.textContent = '';
        } else if (unitCheck?.error && !row.conversion) {
            conversion.append(Object.assign(document.createElement('span'), { className: 'status warning', textContent: unitCheck.error }));
        } else {
            const said = row.conversion
                ? `${row.conversion.from ?? row.signal.unit} → ${row.conversion.to ?? row.target.unit}${row.conversion.note ? ` (${row.conversion.note})` : ''}`
                : row.signal.unit && row.target.unit ? t('twin.setup.mapping.bothIn', { unit: row.target.unit }) : t('twin.setup.mapping.noConversion');
            conversion.append(Object.assign(document.createElement('span'), { textContent: said }));
            const numbers = document.createElement('div');
            numbers.className = 'numbers';
            const scale = Object.assign(document.createElement('input'), { type: 'number', step: 'any', value: String(row.conversion?.scale ?? 1) });
            scale.setAttribute('aria-label', t('twin.setup.mapping.scaleLabel', { name: row.signal.name }));
            const offset = Object.assign(document.createElement('input'), { type: 'number', step: 'any', value: String(row.conversion?.offset ?? 0) });
            offset.setAttribute('aria-label', t('twin.setup.mapping.offsetLabel', { name: row.signal.name }));
            const change = () => {
                const nextScale = Number(scale.value);
                const nextOffset = Number(offset.value);
                if (!Number.isFinite(nextScale) || nextScale === 0 || !Number.isFinite(nextOffset)) return;
                row.conversion = nextScale === 1 && nextOffset === 0 ? null : { ...(row.conversion ?? {}), scale: nextScale, offset: nextOffset };
            };
            scale.addEventListener('change', change);
            offset.addEventListener('change', change);
            numbers.append('×', scale, '+', offset);
            conversion.append(numbers);
        }
        // Why: the suggestion, its confidence and reasons, and a button to use it when it is not in use.
        const why = document.createElement('div');
        why.className = 'why';
        if (row.kept && !usingSuggestion) {
            why.append(Object.assign(document.createElement('small'), { textContent: t('twin.setup.mapping.asLastTime') }));
        } else if (suggestion.target) {
            const badge = Object.assign(document.createElement('span'), { className: `confidence ${suggestion.confidence >= confident ? 'high' : suggestion.confidence >= 0.5 ? 'medium' : 'low'}`, textContent: `${Math.round(suggestion.confidence * 100)}%` });
            why.append(badge, document.createTextNode(usingSuggestion ? t('twin.setup.mapping.suggested') : t('twin.setup.mapping.suggests', { name: suggestion.target.label.replace(/^Shared · /, '') })),
                Object.assign(document.createElement('small'), { textContent: suggestion.reasons.join('; ') }));
            if (!usingSuggestion) {
                const use = Object.assign(document.createElement('button'), { type: 'button', textContent: t('twin.setup.mapping.use') });
                use.addEventListener('click', () => {
                    applySuggestion(row);
                    renderRows();
                });
                why.append(use);
            }
        } else {
            why.append(Object.assign(document.createElement('small'), { textContent: suggestion.reasons.join('; ') }));
        }
        element.append(signal, role, target, conversion, why);
        // The picker over the list (picker.mjs): grouped by subsystem and node, searched, the suggestions first with their reasons, a unit
        // that cannot match marked.
        const suggested = new Map([suggestion, ...(suggestion.alternatives ?? [])].filter((entry) => entry?.target).map((entry) => [`${entry.target.kind}:${entry.target.id}`, entry]));
        enhanceSelect(target, {
            placeholder: row.role ? t('twin.setup.followChange') : '—', searchLabel: t('twin.setup.mapping.findTarget'),
            describe: (option) => {
                const [kind, id] = option.value.split(':');
                const candidate = state.candidates.find((item) => item.kind === kind && item.id === Number(id));
                const offered = suggested.get(option.value);
                const unitCheck = candidate?.unit && row.signal.unit ? unitConversion(row.signal.unit, candidate.unit) : null;
                return {
                    group: candidate ? whereIs(candidate) : '',
                    words: candidate ? `${candidate.words?.join(' ') ?? ''} ${candidate.symbol ?? ''} ${candidate.unit ?? ''}` : '',
                    suggested: Boolean(offered),
                    reason: offered ? `${Math.round(offered.confidence * 100)}%${offered.reasons?.length ? `, ${offered.reasons.join(listSeparator())}` : ''}` : '',
                    warning: unitCheck?.error ? t('twin.setup.mapping.unitMismatch', { to: candidate.unit, from: row.signal.unit }) : ''
                };
            }
        });
        return element;
    }));
    const mapped = state.rows.filter((row) => row.target);
    const measured = mapped.filter((row) => row.role === 'output');
    const waiting = state.rows.filter((row) => row.suggestion.target && !row.target);
    $('#useAllSuggestions').hidden = waiting.length === 0;
    $('#useAllSuggestions').textContent = t('twin.setup.mapping.useAll', { count: waiting.length });
    $('#mappingCount').textContent = t('twin.setup.mapping.count', { mapped: mapped.length, total: state.rows.length, measured: measured.length, inputs: mapped.length - measured.length });
    $('#openRoom').disabled = measured.length === 0;
    $('#setupStatus').className = 'status';
    $('#setupStatus').textContent = measured.length ? '' : t('twin.setup.mapping.needOne');
    renderFollow();
    renderTabsStep();
}

// ---- Step 5: tabs (tabs.mjs) ---------------------------------------------------------------------------------------------------------
function tabSignals() {
    return state.rows.filter((row) => row.target && row.role).map((row) => ({ name: row.name, label: row.target.label?.replace(/^Shared · /, '') ?? row.name, kind: row.role === 'output' ? 'measured' : 'input', group: whereIs(row.target) }));
}
function renderTabsStep() {
    if (!state.source) return;
    const setup = currentSetup();
    const measured = state.rows.filter((row) => row.target && row.role === 'output').length;
    const tabs = setup ? tabsFor(setup) : null;
    $('#stepTabs').hidden = $('#stepMapping').hidden || (measured <= tabsAbove && !tabs);
    $('#tabsSummary').textContent = tabs
        ? t('twin.setup.tabsSummary', { count: tabs.length, names: tabs.map((tab) => tab.name).join(listSeparator()) })
        : t('twin.setup.oneColumn');
}
$('#stepTabsArrange').addEventListener('click', async () => {
    const setup = currentSetup();
    const arranged = await arrangeTabs({ signals: tabSignals(), tabs: setup ? tabsFor(setup) : null });
    if (arranged === undefined) return;
    state.tabs = arranged;
    renderTabsStep();
});

function applySuggestion(row) {
    const { suggestion } = row;
    if (!suggestion.target) return;
    row.role = suggestion.role;
    row.target = state.candidates.find((candidate) => candidate.kind === suggestion.target.kind && candidate.id === suggestion.target.id) ?? null;
    row.conversion = suggestion.conversion;
    row.kept = false;
}

$('#mappingSearch').addEventListener('input', () => renderRows());
$('#useAllSuggestions').addEventListener('click', () => {
    // Each model quantity once: a suggestion whose quantity another row already uses is left.
    for (const row of state.rows) {
        if (row.target || !row.suggestion.target) continue;
        const taken = state.rows.some((other) => other.target && other.target.kind === row.suggestion.target.kind && other.target.id === row.suggestion.target.id);
        if (!taken) applySuggestion(row);
    }
    renderRows();
});

// ---- Opening the control room --------------------------------------------------------------------------------------------------
const liveDefaults = { corrections: {}, members: 32, untracked: [] };

// How often a log's measured signals are read: the median gap between one signal's readings, the most often read of them (0 when the
// source is not a log, or a signal has fewer than two). `readings`: the log's, by signal (latestReadingsBySignal).
function logSpacing(rows, readings) {
    if (!state.log) return 0;
    const spacings = rows.filter((row) => row.role === 'output').map((row) => {
        const gap = medianGap((readings.get(row.signal.id) ?? []).filter((reading) => reading.quality !== 'bad').map((reading) => reading.time));
        return gap > 0 ? gap : Infinity;
    });
    const spacing = Math.min(...spacings);
    return Number.isFinite(spacing) ? spacing : 0;
}


function currentSetup() {
    return normalizeTwinSetup({
        ...(state.saved ?? {}),
        source: state.source.kind === 'file' ? { kind: 'file', fileName: state.source.fileName } : state.source.kind === 'opcua' ? { kind: 'opcua', url: state.source.url, security: state.source.security } : { ...state.source },
        mapping: state.rows.map((row) => ({
            source: row.signal.id, name: row.name, role: row.target ? row.role : null, target: row.target ? { kind: row.target.kind, id: row.target.id } : null,
            unit: row.signal.unit ?? '', conversion: row.conversion ? { scale: row.conversion.scale, offset: row.conversion.offset } : null
        })),
        live: { ...(state.saved?.live ?? {}), speed: state.log?.speed ?? 'follow', follow: state.follow }
    });
}

async function saveSetup(setup) {
    state.saved = setup;
    await api.saveSetup(setup).catch(() => {});
}

// The live twin's source, for the setup: only the signals mapped are followed.
// A BACnet or Modbus device as the control room names its source: the protocol, and the device's address, route and instance or unit.
function deviceSourceLabel(source) {
    if (source.kind === 'bacnet') {
        const address = source.network ? t('twin.setup.source.bacnetRouted', { address: source.address, network: String(source.network), mac: source.mac }) : source.address;
        return `BACnet ${Number.isInteger(source.instance) ? t('twin.setup.source.bacnetLabel', { address, instance: String(source.instance) }) : address}`; // i18n-ignore: a protocol's name
    }
    if (source.kind === 'modbus') return `Modbus ${t('twin.setup.source.modbusLabel', { address: modbusAddress(source), unit: String(source.unitId) })}`; // i18n-ignore: a protocol's name
    return null;
}

function twinSource() {
    const mapped = state.rows.filter((row) => row.target);
    const signal = (row, key) => ({ [key]: row.signal.id, name: row.name, role: row.role, unit: row.signal.unit ?? '' });
    if (state.source.kind === 'file') {
        // Another logger's table is read with the roles the mapping gave its columns.
        const logger = state.log.logger ? { ...state.log.logger.base, signals: mapped.map((row) => ({ column: state.log.logger.columns[row.signal.id], name: row.signal.id, role: row.role, unit: row.signal.unit ?? '' })) } : undefined;
        if (state.log.speed === 'follow' && state.log.path) return { kind: 'file', path: state.log.path, logger };
        return { kind: 'recording', content: state.log.content, speed: state.log.speed === 'Infinity' ? Infinity : Number(state.log.speed === 'follow' ? 600 : state.log.speed), logger };
    }
    if (state.source.kind === 'mqtt') return { kind: 'mqtt', url: state.source.url, signals: mapped.map((row) => signal(row, 'topic')) };
    if (state.source.kind === 'opcua') return { kind: 'opcua', url: state.source.url, security: state.source.security, trustServer: state.source.trustServer, signals: mapped.map((row) => signal(row, 'nodeId')) };
    if (state.source.kind === 'bacnet') {
        const { address, network, mac, instance, interval, cov, clock } = state.source;
        return { kind: 'bacnet', device: { address, ...(network ? { network, mac } : {}), ...(Number.isInteger(instance) ? { instance } : {}) }, interval, ...(cov ? { cov: { limit: 8 } } : {}), ...(clock ? { clock } : {}), signals: mapped.map((row) => signal(row, 'object')) };
    }
    if (state.source.kind === 'modbus') {
        const { transport, host, port, path, baudRate, dataBits, parity, stopBits, unitId, maxRegisters, map, interval, clock } = state.source;
        const device = transport === 'rtu' ? { transport, path, baudRate, dataBits, parity, stopBits, unitId, maxRegisters } : { host, port, unitId, maxRegisters };
        return { kind: 'modbus', device, map, interval, ...(clock ? { clock } : {}), signals: mapped.map((row) => signal(row, 'register')) };
    }
    return { kind: 'push', url: t('twin.setup.source.pushService'), signals: mapped.map((row) => signal(row, 'signal')) };
}

// What the twin runs with: the setup's mapping and conversions, the tolerances read from the first readings, and the twin's settings
// (the setup's, or the defaults: timing from how often the readings come, the model's own time step, a warning at a quarter of the
// first measured signal's tolerance).
function buildRun(setup) {
    const { mapping, conversions } = twinSessionMapping(setup);
    const rows = state.rows.filter((row) => row.target);
    const units = Object.fromEntries(rows.map((row) => [row.name, row.target.unit]));
    for (const [name, conversion] of Object.entries(conversions)) conversion.unit = units[name];
    const tolerances = Object.fromEntries(rows.filter((row) => row.role === 'output').map((row) => {
        const conversion = conversions[row.name];
        const readings = (row.signal.values ?? []).map((value) => ({ value: conversion ? value * conversion.scale + conversion.offset : value }));
        // At least four times the readings' own noise, so a thermometer's scatter is not taken for drift; else a twentieth of the
        // range they moved over.
        const noise = readingNoise(readings.map((reading) => reading.value)) ?? 0;
        return [row.name, readings.length > 1 ? Number(Math.max(defaultTolerance(readings), 4 * noise).toPrecision(2)) : 1]; // number-display: a tolerance kept, not shown
    }));
    const first = mapping.find((entry) => entry.role === 'output');
    const saved = { ...liveDefaults, ...setup.live };
    const { outline } = state.context;
    // The log read once for all its signals (a room of hundreds read it once for each, holding the window for seconds).
    const readings = state.log ? latestReadingsBySignal(state.log.observations) : null;
    const idOfRow = new Map(rows.map((row) => [row.name, row.signal.id]));
    const timeStep = saved.timeStep ?? (state.log ? replayTimeStep(outline.timeStep, (name) => readings.get(idOfRow.get(name) ?? name) ?? [], mapping) : outline.timeStep ?? 60);
    // Timing not kept with the setup follows how often the readings come (src/twinSetup.mjs, defaultTiming): a fast system read every
    // 50 ms is not left with an hour's window.
    const spacing = logSpacing(rows, readings);
    const timing = defaultTiming({ spacing, timeStep });
    let live = { ...timing, ...saved, timeStep };
    // Timing kept with the setup that the twin cannot run with (from a file written elsewhere): the defaults instead, said, since
    // timing is changed only in the room, which the twin would never reach.
    const problem = timingProblem(live);
    if (problem) {
        const fallback = timingProblem({ ...timing, timeStep }) ? { ...defaultTiming({ timeStep: 60 }), timeStep: 60 } : { ...timing, timeStep };
        live = { ...live, ...fallback, trendSpan: saved.trendSpan ?? fallback.trendSpan };
        state.timingReset = t('twin.setup.timingReset', { problem: problem.replace(/\.$/, ''), timing: timingText(fallback) });
    } else state.timingReset = null;
    // With no span kept, the drift is judged over the default for the time between moves the twin runs with (one kept, not the readings').
    if (!(saved.trendSpan > 0)) live = { ...live, trendSpan: defaultTrendSpan(live.stride) };
    // The warning as a rate an hour (a warning a move kept from before, converted at the time between moves it runs with), or the default
    // for the span the drift is judged over: one and a half tolerances over it.
    live = { ...live, alertRate: alertRateOf(live, tolerances[first.signal]) };
    delete live.alert;
    // A live source (a broker, a server, the push service) says nothing of how often its readings come until they come: with no timing
    // kept, the twin waits for its first few readings and chooses from their spacing, as it does from a log's, and says so.
    const fromReadings = !state.log && !problem && !('window' in (setup.live ?? {})) ? { step: !('timeStep' in (setup.live ?? {})) } : null;
    // A default that is not the usual hour, said, so a person knows where it came from and where to change it.
    state.timingChosen = !problem && !('window' in (setup.live ?? {})) && timing.stride !== 600 ? t('twin.setup.timingChosen', { spacing: formatSpan(spacing), timing: timingText(timing), horizon: formatSpan(timing.horizon), span: spanText(live.trendSpan) }) : null;
    const estimating = Object.values(live.corrections).some((correction) => correction.estimate);
    const trackable = estimating ? outline.tunable.map((parameter) => parameter.parameterId).filter((id) => !live.untracked.includes(id)) : [];
    // The model's revision, as this window was told it, in place of the model, which the main process asks the project window for.
    let settings = {
        revision: state.context.revision, mapping, window: live.window, stride: live.stride, horizon: live.horizon, timeStep: live.timeStep,
        tolerances, corrections: structuredClone(live.corrections), conversions,
        estimator: { members: live.members, parameters: trackable, drift: Object.fromEntries(Object.entries(live.drift ?? {}).map(([id, value]) => [Number(id), value])), inputUncertainty: live.inputUncertainty !== false },
        trendSpan: live.trendSpan,
        alertAt: live.alertRate > 0 && tolerances[first.signal] > 0 ? live.alertRate / tolerances[first.signal] : null,
        ...(live.late ? { late: { ...live.late } } : {}),
        ...(live.follow ? { follow: [...live.follow] } : {}),
        // Chosen with the timing from a live source's first readings: the span when none is kept, and the warning when it is the default
        // or a warning a move kept from before (src/liveTwinHost.mjs).
        ...(fromReadings ? { timingFromReadings: {
            ...fromReadings,
            trendSpan: !('trendSpan' in (setup.live ?? {})),
            ...(setup.live?.alertRate !== undefined ? {} : setup.live?.alert !== undefined ? { alertPerMove: setup.live.alert / tolerances[first.signal] } : { alertDefault: true })
        } } : {}),
        // How each input is carried past now in the forecast (src/inputForecast.mjs): held, unless the engineer chose otherwise.
        inputForecasts: Object.fromEntries(Object.entries(live.inputs ?? {}).map(([name, { forecast, ...spans }]) => [name, { choice: forecast, ...spans }]))
    };
    // A log's readings carry its own names for its signals (another logger's columns, the names they were read under); every other
    // source's readings carry the twin's.
    const idOf = (name) => state.rows.find((row) => row.name === name).signal.id;
    const byId = state.source.kind === 'file';
    if (byId) {
        const rename = (object) => Object.fromEntries(Object.entries(object).map(([name, value]) => [idOf(name), value]));
        settings = { ...settings, mapping: mapping.map((entry) => ({ ...entry, signal: idOf(entry.signal) })), conversions: rename(conversions), tolerances: rename(tolerances), corrections: rename(settings.corrections), inputForecasts: rename(settings.inputForecasts) };
    }
    const names = Object.fromEntries(rows.map((row) => [byId ? row.signal.id : row.name, row.name]));
    const sourceLabel = state.source.kind === 'file' ? (state.log.speed === 'follow' ? t('twin.setup.source.followed', { fileName: state.log.fileName })
        : state.log.speed === 'Infinity' ? t('twin.setup.source.playedFull', { fileName: state.log.fileName })
        : t('twin.setup.source.playedAt', { fileName: state.log.fileName, speed: state.log.speed })) : state.source.url ?? deviceSourceLabel(state.source) ?? t('twin.setup.source.pushService');
    return { settings, outline, source: twinSource(), sourceLabel, logFileName: state.log?.fileName ?? '', nameOf: (signal) => names[signal] ?? signal, layout: setup.layout, live };
}

// The room's tabs: as arranged here, or as kept with the setup, or suggested for a room of more than tabsAbove measured signals.
function tabsFor(setup) {
    if (state.tabs !== undefined) return state.tabs;
    if (setup.layout?.tabs) return setup.layout.tabs;
    return suggestTabs({ outline: state.context.outline, mapping: setup.mapping, projectName: state.context.projectName || t('twin.tabs.signals') });
}

async function startTwin(carried = null) {
    let setup = currentSetup();
    const tabs = tabsFor(setup);
    const { tabs: _kept, ...layout } = setup.layout ?? {};
    setup = normalizeTwinSetup({ ...setup, layout: tabs ? { ...layout, tabs } : layout });
    let run;
    try {
        run = { ...buildRun(setup), carried };
    } catch (error) {
        $('#setupStatus').className = 'status warning';
        $('#setupStatus').textContent = t('twin.setup.couldNotStart', { error: cleanError(error) });
        return;
    }
    await saveSetup(setup);
    openRoom(run);
    if (state.timingReset) addEvent('lean', t('twin.setup.event.defaultTiming'), state.timingReset);
    if (state.timingChosen) addEvent('info', t('twin.room.event.timingFollows'), state.timingChosen);
    try {
        await api.liveTwin.start(run.settings, run.source, state.context.projectPath ?? null);
    } catch (error) {
        $('#setupStatus').className = 'status warning';
        $('#setupStatus').textContent = t('twin.setup.couldNotStart', { error: cleanError(error) });
        abandonRoom();
    }
}

$('#openRoom').addEventListener('click', async () => {
    state.memory = rememberMapping(state.memory, state.rows.filter((row) => row.target).map((row) => ({ name: row.signal.name, role: row.role, target: row.target, conversion: row.conversion })), state.context.outline);
    await api.memory.save(state.memory).catch(() => {});
    await startTwin();
});

// ---- The control room and the engineer's view ------------------------------------------------------------------------------------
initRoom({
    api,
    candidates: () => state.candidates,
    // The project's name, which a controller binding may be narrowed to (docs/proposals/humanInputBinding.md).
    projectName: () => state.context?.projectName ?? '',
    saveLayout: (layout) => saveSetup(normalizeTwinSetup({ ...state.saved, layout: { ...layout, ...(state.saved?.layout?.bounds ? { bounds: state.saved.layout.bounds } : {}) } })),
    saveRecord: (record) => saveSetup(normalizeTwinSetup({ ...state.saved, record })),
    backToSetup: () => closeRoom(),
    askProject: (action, payload) => api.askProject(action, payload),
    // The model's outline as the project window last gave it, which a change applied to the twin brings it up to.
    outline: () => state.context?.outline ?? null,
    // Where a state or shared parameter is in the model, by its subsystems and node, for the pickers' groups.
    whereIs: (candidate) => whereIs(candidate),
    // Follow more here, on a strip: what may be followed of its node, and the dialog opened at it.
    followNear: (stateId) => followNear(stateId),
    followMore: (stateId) => openRoomFollow(followNear(stateId)),
    reportStatus: (status) => api.reportStatus?.(status).catch(() => {}),
    // A recording the twin made, offered in the setup as a log to play again.
    replayRecording: async (path) => {
        try {
            const content = await api.liveTwin.readRecording(path);
            await api.liveTwin.stop();
            state.carry = new Map(state.rows.filter((row) => row.target).map((row) => [row.name, row]));
            closeRoom();
            chooseSourceTile('file');
            offerLog(content, { fileName: path.split(/[\\/]/).pop(), path, speed: $('#fileSpeed').value });
        } catch (error) {
            $('#roomStatus').textContent = t('twin.setup.recordingFailed', { error: cleanError(error) });
        }
    }
});
initEngineer({
    api,
    states: () => state.candidates.filter((candidate) => candidate.kind === 'state'),
    askProject: (action, payload) => api.askProject(action, payload),
    saveLive: (partial) => saveSetup(normalizeTwinSetup({ ...state.saved, live: { ...(state.saved?.live ?? {}), ...partial } })),
    // The twin started again with the engineer's settings, kept with the setup.
    restartWith: async (live) => {
        const twin = currentTwin();
        const { window, stride, horizon, trendSpan, timeStep, corrections, members, untracked, drift, inputs = {}, inputUncertainty = true, late = null } = live;
        state.saved = normalizeTwinSetup({ ...state.saved, live: { ...(state.saved?.live ?? {}), window, stride, horizon, trendSpan, timeStep, corrections, members, untracked, drift, inputs, inputUncertainty, late } });
        await api.liveTwin.stop();
        const estimated = Object.entries(corrections).filter(([, correction]) => correction.estimate).map(([name]) => name);
        await startTwin({
            events: twin?.events ?? [],
            said: [t('twin.setup.event.restarted'), `${t('twin.setup.event.restartedSettings', { timing: timingText({ window, stride }), horizon: formatSpan(horizon), span: formatSpan(trendSpan), timeStep: formatSpan(timeStep) })}${estimated.length ? t('twin.setup.event.restartedEstimating', { names: estimated.map((name) => state.rows.find((row) => row.name === name)?.target?.label ?? name).join(listSeparator()) }) : ''}${Object.values(inputs).some((setting) => setting.forecast !== 'hold') ? t('twin.setup.event.restartedAhead', { inputs: Object.entries(inputs).filter(([, setting]) => setting.forecast !== 'hold').map(([name, setting]) => `${state.rows.find((row) => row.name === name)?.target?.label?.replace(/^Shared · /, '') ?? name} ${labelInSentence(forecastLabels[setting.forecast])}`).join(listSeparator()) }) : ''}`]
        });
    }
});
// Sent as text (src/twinEventText.mjs), read here.
api.liveTwin.onEvent((text) => handleEvent(eventFromText(text)));
// Where a tutorial's step points in this window (its `twinTarget`, by name): the next thing to press or set here, as this window stands.
const visibleHere = (selector) => {
    const found = typeof selector === 'string' ? document.querySelector(selector) : selector;
    return found && found.getClientRects().length && !found.closest('[hidden]') ? found : null;
};
const forecastField = (input, kind) => document.querySelector(`#inputForecastRows .${kind}[data-input="${CSS.escape(input)}"]`);
const tutorialTargets = {
    // "See a demonstration", then (when the step names a pace) "Data arrives", then the demonstration's button.
    chooseDemo: ({ variant, pace }) => {
        if (!$('#demosDialog').open) return '#openDemos';
        if (pace && $('#demoPace').value !== pace) return '#demoPace';
        return `[data-demo="${CSS.escape(variant ?? '')}"]`;
    },
    room: () => '#health',
    drift: () => '#healthDrift',
    // Every suggestion used, if offered, then the room opened.
    review: () => visibleHere('#useAllSuggestions') && !$('#useAllSuggestions').disabled ? '#useAllSuggestions' : '#openRoom',
    // Engineer opened, Refit, then (once it has fitted) keeping it.
    refit: () => ($('#engineer').hidden ? '#engineerToggle' : visibleHere('#refitKeep') ? '#refitKeep' : '#refitRun'),
    // The sandbox opened, the heater set to 0, Run ahead, then Back to live.
    try: () => {
        if ($('#sandboxBar').hidden) return '#trySomething';
        if (/Ran ahead/.test($('#sandboxStatus').textContent)) return '#sandboxBack';
        const input = document.querySelector('#sandboxInputs input');
        return input && input.value !== '0' ? input : '#sandboxRun';
    },
    // Engineer opened, the input's forecast set to a plan, its time zone, the plan typed, then "Start again with these".
    plan: ({ input, timeZone }) => {
        if ($('#engineer').hidden) return '#engineerToggle';
        const choice = forecastField(input, 'forecastChoice');
        if (!choice || choice.value !== 'plan') return choice;
        const zone = forecastField(input, 'forecastZone');
        if (zone && timeZone && zone.value.trim() !== timeZone) return zone;
        const plan = forecastField(input, 'forecastPlan');
        if (plan && !plan.value.trim()) return plan;
        // Once started again with the plan, nothing is left to press: the step waits for the forecast to turn. A setting it cannot start
        // with keeps the button off, and the ring goes to what says why.
        return !$('#restartTwin').disabled || $('#restartNote').classList.contains('warning') ? '#restartTwin' : null;
    }
};
// A control the step points at that cannot be pressed yet is never ringed, as in the project window: the ring goes to the line that says
// why (what the control is described by), or else to the twin's status, and the banner says the step waits there. The ring moves to the
// control the moment it can be pressed (the ring is placed again every 300 ms).
function standIn(target) {
    if (!target?.matches(':disabled')) return { element: target, waiting: null };
    const reasons = (target.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id));
    const reason = reasons.find((found) => found && visibleHere(found) && found.textContent.trim()) ?? visibleHere('#healthTwin');
    const name = target.getAttribute('aria-label') || target.textContent.trim() || t('twin.tutorial.it');
    const why = reason ? reasonInSentence(reason.textContent) : '';
    return { element: reason ?? null, target, waiting: why ? t('twin.tutorial.cannotPressBecause', { name, why }) : t('twin.tutorial.cannotPress', { name }) };
}
const tutorialPlace = () => {
    const reference = tutorialTarget ? tutorialTargets[tutorialTarget.name]?.(tutorialTarget) : null;
    return standIn(reference ? visibleHere(reference) : null);
};
// The ring around it, as the project window draws one around its own controls: brought into view once (inside the Engineer view, which
// scrolls), and moved into a dialog while one is open, which sits above everything else.
const tutorialRing = document.createElement('div');
tutorialRing.className = 'tutorialRing';
tutorialRing.hidden = true;
tutorialRing.setAttribute('aria-hidden', 'true');
document.body.append(tutorialRing);
let tutorialTarget = null;
let tutorialRingTimer = null;
let tutorialRingScrolledTo = null;
function placeTutorialRing() {
    const { element: target, waiting } = tutorialPlace();
    const host = document.querySelector('dialog[open]') ?? document.body;
    if (tutorialRing.parentElement !== host) host.append(tutorialRing);
    tutorialRing.hidden = !target;
    $('#tutorialBannerWaiting').hidden = !waiting || $('#tutorialBanner').hidden;
    if ($('#tutorialBannerWaiting').textContent !== (waiting ?? '')) $('#tutorialBannerWaiting').textContent = waiting ?? '';
    if (!target) return;
    if (tutorialRingScrolledTo !== target) {
        tutorialRingScrolledTo = target;
        // To the middle: the Engineer view's footer stays at its bottom, over whatever is scrolled only as far as the edge.
        target.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    const rect = target.getBoundingClientRect();
    const margin = 4;
    Object.assign(tutorialRing.style, { left: `${rect.left - margin}px`, top: `${rect.top - margin}px`, width: `${rect.width + 2 * margin}px`, height: `${rect.height + 2 * margin}px` });
    tutorialRing.classList.toggle('tutorialRingPulse', target.matches('button, select, input, textarea') && !target.disabled);
}
// What waits for the twin changed (its first move came, it stopped): the ring moves now, not at the next tick.
document.addEventListener('twinwaitschanged', () => { if (tutorialTarget) placeTutorialRing(); });
// For the tests: the ring as it stands, as the project window's tour reports its own.
window.__debugTutorialRing = () => {
    // Placed now, as the next tick would, so the ring and the banner's note are reported as they stand together.
    if (tutorialTarget) placeTutorialRing();
    const place = tutorialTarget ? tutorialPlace() : { element: null, waiting: null };
    const element = tutorialRing.hidden ? null : place.element;
    const rect = element?.getBoundingClientRect();
    const top = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
    return {
        target: tutorialTarget?.name ?? null, shown: Boolean(element), ringed: element ? `${element.tagName.toLowerCase()}#${element.id}` : null,
        on: top ? `${top.tagName.toLowerCase()}#${top.id}.${String(top.className)}` : null,
        onScreen: Boolean(rect) && rect.left >= -2 && rect.top >= -2 && rect.right <= window.innerWidth + 2 && rect.bottom <= window.innerHeight + 2,
        uncovered: Boolean(element && top && (element.contains(top) || top.contains(element))),
        banner: !$('#tutorialBanner').hidden, focused: document.hasFocus(), visible: !document.hidden,
        // What is ringed can be used: it is not a control that is off. The step's own control, when it is off, is said with the note the
        // banner shows meanwhile.
        disabled: Boolean(element?.matches(':disabled')), targetDisabled: Boolean(place.target),
        offControl: place.target ? `${place.target.tagName.toLowerCase()}#${place.target.id}` : null,
        waiting: $('#tutorialBannerWaiting').hidden ? null : $('#tutorialBannerWaiting').textContent
    };
};
// The project window's tutorial step, when its work is here: shown in a banner of its own, since this window covers the card, with a ring
// on what to do next here.
api.onTutorialStep?.((step) => {
    $('#tutorialBanner').hidden = !step;
    const target = step?.target && tutorialTargets[step.target.name] ? step.target : null;
    // Sent again whenever the step's status changes: only another target is brought into view afresh.
    if (JSON.stringify(target) !== JSON.stringify(tutorialTarget)) tutorialRingScrolledTo = null;
    tutorialTarget = target;
    clearInterval(tutorialRingTimer);
    tutorialRingTimer = tutorialTarget ? setInterval(placeTutorialRing, 300) : null;
    placeTutorialRing();
    if (!step) return;
    $('#tutorialBannerLabel').textContent = step.label || t('tour.label');
    $('#tutorialBannerTitle').textContent = step.title;
    $('#tutorialBannerText').textContent = step.text;
    $('#tutorialBannerStatus').textContent = step.status ?? '';
    $('#tutorialBannerStatus').hidden = !step.status;
});
// A step the project window's tutorial asks of this window ("Skip this step", docs/proposals/tutorials.md): done as its buttons here do
// it, once the window has its context.
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function until(ready, timeout) {
    const end = Date.now() + timeout;
    while (!ready() && Date.now() < end) await pause(100);
    return ready();
}
const tutorialActions = {
    demo: async ({ variant, pace = 'own' } = {}) => {
        if ([...$('#demoPace').options].some((option) => option.value === pace)) $('#demoPace').value = pace;
        document.querySelector(`[data-demo="${CSS.escape(variant)}"]`)?.click();
    },
    useSuggestions: async () => {
        await until(() => !$('#useAllSuggestions').hidden || !$('#openRoom').disabled, 15000);
        if (!$('#useAllSuggestions').hidden) $('#useAllSuggestions').click();
        await until(() => !$('#openRoom').disabled, 5000);
        $('#openRoom').click();
    },
    refitAndKeep: async () => {
        if ($('#engineer').hidden) $('#engineerToggle').click();
        // At 60×, the twin's first move (which a refit needs) comes about a minute in.
        if (!await until(() => !$('#refitRun').disabled, 180000)) return;
        $('#refitRun').click();
        if (!await until(() => !$('#refitKeep').hidden, 60000)) return;
        $('#refitKeep').click();
    },
    tryAndKeep: async () => {
        if ($('#sandboxBar').hidden) $('#trySomething').click();
        if (!await until(() => !$('#sandboxBar').hidden && Boolean(document.querySelector('#sandboxInputs input')), 10000)) return;
        document.querySelector('#sandboxInputs input').value = '0';
        $('#sandboxRun').click();
        await until(() => /Ran ahead/.test($('#sandboxStatus').textContent), 30000);
        $('#sandboxBack').click();
    },
    // An input's forecast from a plan, written as a person writes it in the engineer's view, and the twin started again with it.
    planInput: async ({ input, plan, timeZone }) => {
        if ($('#engineer').hidden) $('#engineerToggle').click();
        const field = (selector) => document.querySelector(`#inputForecastRows ${selector}[data-input="${CSS.escape(input)}"]`);
        if (!await until(() => Boolean(field('.forecastChoice')), 10000)) return;
        const set = (element, value) => {
            element.value = value;
            element.dispatchEvent(new Event('input', { bubbles: true }));
            element.dispatchEvent(new Event('change', { bubbles: true }));
        };
        set(field('.forecastChoice'), 'plan');
        set(field('.forecastZone'), timeZone);
        set(field('.forecastPlan'), plan);
        if (!$('#restartTwin').disabled) $('#restartTwin').click();
    }
};
api.onTutorialAction?.(async (action, argument) => {
    for (let waited = 0; !state.context && waited < 50; waited += 1) await pause(100);
    await tutorialActions[action]?.(argument);
});

// ---- The window's context ------------------------------------------------------------------------------------------------------
api.onContext(async (context) => {
    // The setup kept with this project; one kept from before is kept only while it is the same project (a context sent again, before the
    // project has saved the setup). Another project, a demonstration's say, starts from its own or none: never from the one before, whose
    // timing (a motor's five-second window and millisecond step, given a house's day of data) can be far from what it needs.
    // A demonstration opened afresh is another take: it starts from its own setup, not from settings changed in the take before.
    const sameProject = !context.fresh && state.context && context.projectPath === state.context.projectPath && context.projectName === state.context.projectName;
    state.context = context;
    state.saved = normalizeTwinSetup(context.setup) ?? (sameProject ? state.saved : null);
    state.follow = state.saved?.live?.follow;
    state.tabs = undefined;
    state.memory = await api.memory.get().catch(() => ({}));
    renderModel();
    // A twin in its room is left as it is; one that has stopped, its room left for the setup (a demonstration picked again), is not in
    // the way of the readings being matched to the model that came.
    if (currentTwin()?.running || !$('#room').hidden) return;
    // A log handed over by the tuning card's replay: chosen as the source.
    if (context.log?.content) {
        chooseSourceTile('file');
        offerLog(context.log.content, { fileName: context.log.fileName || 'the log', path: context.log.path ?? null, speed: $('#fileSpeed').value });
        return;
    }
    // A model opened again (a demonstration's, or the project changed) with readings already chosen: they are matched again, keeping what
    // was chosen while it is the same project.
    if (state.signals.length) {
        offerSignals(state.signals, { keep: sameProject });
        if (state.log) sourceStatus(matchedText(), 'good', 'file');
        continueDemo();
        return;
    }
    // A setup kept with the project: its source is chosen again, and its mapping comes back when the source's signals are found.
    const saved = state.saved;
    if (saved?.source) {
        chooseSourceTile(saved.source.kind);
        if (saved.source.kind === 'mqtt') $('#mqttUrl').value = saved.source.url;
        if (saved.source.kind === 'opcua') {
            $('#opcuaUrl').value = saved.source.url;
            $('#opcuaSecurity').value = saved.source.security;
        }
        if (saved.source.kind === 'bacnet') {
            $('#bacnetAddress').value = saved.source.address;
            $('#bacnetNetwork').value = saved.source.network ? String(saved.source.network) : '';
            $('#bacnetMac').value = saved.source.mac ?? '';
            $('#bacnetInstance').value = Number.isInteger(saved.source.instance) ? String(saved.source.instance) : '';
            if (saved.source.network) $('[data-form="bacnet"] > .bacnetRoute').open = true;
            $('#bacnetCov').checked = saved.source.cov === true;
            if ([...$('#bacnetInterval').options].some((option) => Number(option.value) === saved.source.interval)) { $('#bacnetInterval').value = String(saved.source.interval); bacnetIntervalChosen = true; }
        }
        if (saved.source.kind === 'modbus') {
            $('#modbusTransport').value = saved.source.transport === 'rtu' ? 'rtu' : 'tcp';
            if (saved.source.transport === 'rtu') {
                $('#modbusBaud').value = String(saved.source.baudRate);
                $('#modbusFormat').value = `${saved.source.dataBits}${{ none: 'N', even: 'E', odd: 'O' }[saved.source.parity]}${saved.source.stopBits}`;
                showModbusTransport();
                loadSerialPorts(saved.source.path);
            } else {
                $('#modbusHost').value = saved.source.host;
                $('#modbusPort').value = String(saved.source.port);
            }
            $('#modbusUnit').value = String(saved.source.unitId);
            if ([...$('#modbusInterval').options].some((option) => Number(option.value) === saved.source.interval)) $('#modbusInterval').value = String(saved.source.interval);
            if (saved.source.map) showModbusMap(saved.source.map, saved.source.mapName);
        }
        refreshSourceMarks();
        sourceStatus(saved.source.kind === 'file' ? t('twin.setup.source.lastFile', { fileName: saved.source.fileName }) : t('twin.setup.source.setUpBefore'), '', saved.source.kind);
    }
});

// The project's model changed in the project window: the setup shows it, and a running twin offers it to the engineer.
api.onModelChanged((text) => {
    if (!state.context) return;
    const { revision, outline, change } = JSON.parse(text);
    state.context = { ...state.context, outline, revision };
    renderModel();
    if (currentTwin()?.running) modelChanged({ revision, change });
    else if (state.signals.length && $('#room').hidden) {
        offerSignals(state.signals, { keep: true });
        continueDemo();
    }
});

// For the interaction tests: the chosen log's speed set to one the list does not offer, and the running twin's view.
window.__debugTwinWindow = {
    setSpeed: (speed) => { if (state.log) state.log.speed = String(speed); },
    twin: () => currentTwin(),
    // The revision of the project's model this window has, for a test to know a change made in the project window has come.
    revision: () => state.context?.revision ?? null,
    // A log handed over as text, as if chosen.
    offerLog: (content, fileName) => {
        chooseSourceTile('file');
        offerLog(content, { fileName, speed: $('#fileSpeed').value });
    },
    summary: () => {
        const twin = currentTwin();
        return twin ? { startedAt: twin.startedAt.toISOString(), running: twin.running, ended: twin.ended ?? null, moves: twin.cycles.length, last: structuredClone(twin.cycles.at(-1) ?? null), sandbox: Boolean(twin.sandbox), recordedTo: twin.recordedTo ?? null } : null;
    }
};
