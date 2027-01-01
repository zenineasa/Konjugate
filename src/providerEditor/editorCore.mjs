/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The code editor itself (docs/proposals/codeEditor.md, "One editor on the web"): CodeMirror, the toolbar, Convert, Check, Apply, Cancel
// and the unsaved-changes guard. Neither host owns it. The desktop's window (src/providerEditor/renderer.mjs) and the web edition's
// in-page panel (src/renderer/webShims/providerEditor.mjs) each hand it an element to fill and a host:
//
//   validate(source, kind)        → { valid, diagnostics: [{ line, column, severity, message }] }, { valid: null, message } when
//                                    the program cannot be checked here (or its check took too long), or { superseded: true } when a
//                                    newer check took its place (src/lintScheduler.mjs)
//   test(source, kind, request)   → the engine's Test (testProgram) at request { inputs, time, steps, stepSize }: { available, ok,
//                                    program, problems, problemDetails, checks, trace, reason? }
//   apply(source, target)         → { applied, error? } from the project
//   close()                       → closes the window or hides the panel (the editor has already decided it may)
//   setTitle(text)                → "Heater · Program"
//   dirtyChanged(dirty)           → optional: told whenever there come to be, or stop being, unsaved changes
//   describe(source, kind, inputs) → optional: the engine's description of a version 2 program (describeProgram: its ports, memory and
//                                    clock with their lines), or { available: false, reason } where it cannot be read
//   bind(key, value, target)      → optional: binds the input `key` to the candidate `value` (null: to nothing) in the project, and
//                                    answers { applied, error?, ports, checkInputs } with the program's bindings as they are now
//   openExternal(url)             → optional: opens a link (hover's "Writing a program ›") outside the editor
// The payload may carry programKind ('relationship' or 'node': which examples fit), blankTemplates ([{ id, label, description,
// source }], written by the project from the program's bindings) and showTemplates (Write program: open with Template ▾ showing).
//   testObjective(source, target) → optional: a tuning objective run once on one trial, { available, ok, value, reports, message, line,
//                                    reason? } (purpose 'objective': its keys in Ports from payload.objectivePorts, and this as Test)
//   reportStatus(status)          → optional: what lint and Check found on a source, { kind, source, problems: [{ line, message }],
//                                    checkPassed }, for the card's status line
//   restorePrevious(target)       → optional: puts back the program the last Use the C++ program replaced (payload.previousKind)
//   askAssistant(target, cpp)     → optional (the desktop): opens the model assistant with a request to write the C++ version's body;
//                                    its answer comes back through setDraft(target, source)
// Write it in C++ (payload.companion: { kind: 'python', source }): the editor writes the C++ version of that Python program from the
// engine's description of it (describe), beside it, Test runs both on the same inputs, and Apply is Use the C++ program.
//   installPackages(packages)     → optional (the desktop): installs packages into Konjugate's Python, { ok, installed, message },
//                                    offered when validate answers missingModules ([{ module, package, line }]) with canInstall
//   useComputerPython()           → optional (the desktop): chooses this computer's Python, offered when validate says it has the
//                                    missing modules (computerHas)
//
// It touches no Electron global, so it runs the same in the window and in the web page.

import { EditorView, basicSetup } from 'codemirror';
import { hoverTooltip } from '@codemirror/view';
import { snippetCompletion } from '@codemirror/autocomplete';
import { Compartment, EditorSelection, EditorState, StateEffect } from '@codemirror/state';
import { cpp, cppLanguage } from '@codemirror/lang-cpp';
import { python, pythonLanguage } from '@codemirror/lang-python';
import { forceLinting, linter, lintGutter } from '@codemirror/lint';
import {
    buildThemeExtensions, customThemeFields, customTokenFields, defaultThemeId, themeFromCustomColors, themePresets
} from './themes.mjs';
import { convertProgramToVersion2, olderFormatNotice } from '../programConversion.mjs';
import { programSourceVersion } from '../providerTemplate.mjs';
import { formatPortValue, portsTable } from './portsTable.mjs';
import { exactNumberText, onDigitsShownChange } from '../renderer/valueFormat.mjs';
import { portBindingChoices } from '../programBinding.mjs';
import { sourceMemory, sourcePorts } from './sourcePorts.mjs';
import { programCompletions, programHover } from './completions.mjs';

// Asks the linter to check again although the code has not changed (Test's or the model's problems to underline). CodeMirror's
// forceLinting alone runs only a check already waiting: once the check of the last keystroke has run, it does nothing, so Test's problem
// was underlined only when Test answered within the linter's delay (a slow computer, GitHub's Windows runner in 2.1.4, missed it).
const relintEffect = StateEffect.define();
const asksToRelint = (update) => update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(relintEffect)));
import { programExamples } from '../programExamples.mjs';
import { compareOutputs, cppVersionOfPython } from '../writeInCpp.mjs';
import { formatCell, nudgedValue, outputsUnmoved, plotPath, tableText, testInputs, testSummary, traceTable } from './testTable.mjs';
import { lintHash } from '../lintScheduler.mjs';
import { joinList, localizedMessage, t, translateTree } from '../i18n.mjs';
import {
    confirmLeave, createEditorSession, formatLabel, leaveQuestion, portDeclarationLine, problemCountText, programEditorTitle, sameTarget
} from './editorSession.mjs';

// A shown number's tooltip: every digit, when the text shown has fewer (docs/proposals/numberDisplay.md); none otherwise.
const exactTitle = (value, shown) => (typeof value === 'number' && Number.isFinite(value) && exactNumberText(value) !== shown ? exactNumberText(value) : '');

// The language is set before this module loads (startLanguage.mjs), so these are in it.
const themeLabels = Object.fromEntries(['background', 'foreground', 'gutterBackground', 'gutterForeground', 'caret', 'comment', 'keyword', 'string', 'number', 'function', 'typeName']
    .map((field) => [field, t(`codeEditor.theme.${field}`)]));

const markup = `
    <div class="programEditorToolbar">
        <span id="programEditorFormat" class="kindBadge"></span>
        <button id="programEditorConvert" class="linkButton" type="button" hidden data-i18n="codeEditor.convert">Convert to version 2 ›</button>
        <button id="programEditorProblems" class="problemCount" type="button" role="status" data-i18n="codeEditor.checking">Checking…</button>
        <span class="toolbarSpacer"></span>
        <button id="programEditorTemplates" class="secondaryButton" type="button" hidden aria-haspopup="true" aria-expanded="false" title="Start from a blank template or a worked example (undo takes it back)" data-i18n="codeEditor.template" data-i18n-attr="title:codeEditor.templateTitle">Template ▾</button>
        <div id="programEditorTemplateMenu" class="programEditorMenu templateMenu" hidden role="menu"></div>
        <button id="programEditorTest" class="secondaryButton" type="button" hidden title="Runs the program once at the model's values, with its standard checks: its ports, its outputs, purity and its memory" data-i18n="codeEditor.test" data-i18n-attr="title:codeEditor.testTitle">Test</button>
        <button id="programEditorCancel" class="secondaryButton" type="button" title="Close without applying" data-i18n="common.cancel" data-i18n-attr="title:codeEditor.cancelTitle">Cancel</button>
        <button id="programEditorApply" class="applyButton" type="button" title="Apply to the model (Ctrl+S)" data-i18n="codeEditor.apply" data-i18n-attr="title:codeEditor.applyTitle">Apply</button>
        <button id="programEditorMore" class="moreButton" type="button" aria-label="More" data-i18n-attr="aria-label:codeEditor.more" aria-haspopup="true" aria-expanded="false">⋯</button>
        <div id="programEditorMenu" class="programEditorMenu" hidden>
            <label><span data-i18n="codeEditor.colourTheme">Colour theme</span><select id="programEditorTheme" aria-label="Editor colour theme" data-i18n-attr="aria-label:codeEditor.colourThemeLabel"></select></label>
            <div id="programEditorThemeColors" class="themeColors" hidden></div>
        </div>
    </div>
    <div id="programEditorFormatNotice" class="editorNotice" hidden>
        <span id="programEditorFormatNoticeText"></span>
        <button id="programEditorNoticeConvert" class="linkButton" type="button" data-i18n="codeEditor.convert">Convert to version 2 ›</button>
    </div>
    <div id="programEditorApplyFailure" class="editorNotice failure" hidden role="alert"></div>
    <div id="programEditorFromAssistant" class="editorNotice" hidden role="status" data-i18n="codeEditor.writeInCpp.fromAssistant">The assistant's C++ program is here, not yet used: run Test to compare it with the Python program.</div>
    <div id="programEditorReplaced" class="editorNotice" hidden>
        <span data-i18n="codeEditor.writeInCpp.replacedNote">This program replaced a Python program, which is kept with it.</span>
        <button id="programEditorRestorePrevious" class="linkButton" type="button" data-i18n="codeEditor.writeInCpp.backToPython">Back to the Python program</button>
    </div>
    <div id="programEditorPackages" class="editorNotice" hidden role="status">
        <span id="programEditorPackagesText"></span>
        <span id="programEditorPackagesActions"></span>
    </div>
    <div id="programEditorConvertPanel" class="editorConvertPanel" hidden>
        <p id="programEditorConvertSummary" class="convertSummary"></p>
        <ul id="programEditorConvertNotes" class="convertNotes"></ul>
        <div class="convertColumns">
            <div><h3 data-i18n="codeEditor.asItIs">As it is</h3><pre id="programEditorConvertBefore"></pre></div>
            <div><h3 id="programEditorConvertAfterHeading" data-i18n="codeEditor.converted">Converted</h3><pre id="programEditorConvertAfter"></pre></div>
        </div>
        <div class="convertActions">
            <button id="programEditorConvertCancel" class="secondaryButton" type="button" data-i18n="codeEditor.keepAsItIs">Keep it as it is</button>
            <button id="programEditorConvertAccept" class="applyButton" type="button" data-i18n="settings.useIt">Use it</button>
        </div>
    </div>
    <div class="programEditorBody">
        <aside id="programEditorCompanion" class="programEditorCompanion" hidden>
            <header><strong data-i18n="codeEditor.writeInCpp.companion">The Python program, as it is</strong><small data-i18n="codeEditor.writeInCpp.companionNote">Unchanged until you use the C++ program</small>
                <button id="programEditorAskAssistant" class="linkButton" type="button" hidden title="Opens the assistant with this request; it is sent this program's Python source and this C++ draft when you send it" data-i18n="codeEditor.writeInCpp.askAssistant" data-i18n-attr="title:codeEditor.writeInCpp.askAssistantTitle">Ask the assistant to write the body</button></header>
            <pre id="programEditorCompanionSource"></pre>
        </aside>
        <div id="programEditorHost" class="programEditorHost"></div>
        <aside id="programEditorSide" class="programEditorSide" hidden>
            <div id="programEditorSideResize" class="sideResize" title="Drag to resize" data-i18n-attr="title:codeEditor.dragToResize"></div>
            <div class="sideTabs">
                <button class="sideTab active" type="button" data-side-tab="ports" data-i18n="codeEditor.ports">Ports</button>
                <button class="sideTab" type="button" data-side-tab="test" hidden data-i18n="codeEditor.test">Test</button>
                <span class="toolbarSpacer"></span>
                <button id="programEditorFold" class="foldButton" type="button" title="Fold the panel away" aria-label="Fold the panel away" data-i18n-attr="title:codeEditor.fold;aria-label:codeEditor.fold">›</button>
            </div>
            <div id="programEditorPorts" class="portsPanel" data-side-panel="ports">
                <p id="programEditorPortsNote" class="portsNote" hidden></p>
                <div id="programEditorPortsList" class="portsList" role="list"></div>
            </div>
            <div id="programEditorTestPanel" class="testPanel" data-side-panel="test" hidden>
                <div id="programEditorObjectiveTest" class="objectiveTest" hidden>
                    <p class="testHold" data-i18n="codeEditor.objectiveTestHold">Test runs the objective once, on one trial: the model at its current values, for the tuning card's run length and step.</p>
                    <button id="programEditorRunObjective" class="secondaryButton" type="button" data-i18n="codeEditor.runOnce">Run once</button>
                    <p id="programEditorObjectiveSummary" class="testSummary" role="status"></p>
                    <ul id="programEditorObjectiveProblems" class="testProblems"></ul>
                    <table id="programEditorObjectiveReports" class="objectiveReports" hidden></table>
                </div>
                <div class="testHead" data-test-part="program"><span data-i18n="codeEditor.inputs">Inputs</span><small data-i18n="codeEditor.inputsHint">from the model now, editable</small><button id="programEditorTestReset" class="linkButton" type="button" title="The model's values again" data-i18n="codeEditor.reset" data-i18n-attr="title:codeEditor.resetTitle">Reset</button></div>
                <div id="programEditorTestInputs" class="testInputs" data-test-part="program"></div>
                <div class="testControls" data-test-part="program">
                    <button id="programEditorRunOnce" class="secondaryButton" type="button" data-i18n="codeEditor.runOnce">Run once</button>
                    <button id="programEditorStep" class="secondaryButton" type="button" data-i18n="codeEditor.step">Step</button>
                    <input id="programEditorSteps" class="testSteps" type="number" min="1" max="10000" step="1" value="10" aria-label="Steps" data-i18n-attr="aria-label:codeEditor.steps">
                    <label class="testStepSize"><span>Δt</span><input id="programEditorStepSize" type="number" min="0" step="any" aria-label="Step size in seconds" data-i18n-attr="aria-label:codeEditor.stepSize"><span>s</span></label>
                </div>
                <p id="programEditorTestHold" class="testHold" data-test-part="program"></p>
                <p id="programEditorTestSummary" class="testSummary" role="status" data-test-part="program"></p>
                <p id="programEditorCompare" class="testSummary" role="status" hidden></p>
                <ul id="programEditorTestChecks" class="testChecks" data-test-part="program"></ul>
                <ul id="programEditorTestProblems" class="testProblems" data-test-part="program"></ul>
                <ul id="programEditorTestHints" class="testHints" data-test-part="program"></ul>
                <div id="programEditorTestResults" class="testResults" hidden>
                    <div class="testHead"><span data-i18n="codeEditor.results">Results</span><button id="programEditorTestCopy" class="linkButton" type="button" title="Copy the table at full precision" data-i18n="common.copy" data-i18n-attr="title:codeEditor.copyTitle">Copy</button></div>
                    <div class="testTableWrap"><table id="programEditorTestTable"></table></div>
                    <div class="testPlot"><svg id="programEditorTestPlot" viewBox="0 0 240 48" preserveAspectRatio="none" aria-hidden="true"><path></path></svg><select id="programEditorTestPlotColumn" aria-label="The column the plot shows" data-i18n-attr="aria-label:codeEditor.plotColumn"></select></div>
                </div>
            </div>
        </aside>
        <button id="programEditorUnfold" class="unfoldButton" type="button" hidden title="Show the Ports panel" data-i18n="codeEditor.unfold" data-i18n-attr="title:codeEditor.unfoldTitle">‹ Ports</button>
    </div>
    <div id="programEditorLeave" class="programEditorLeave" hidden>
        <div class="leaveCard" role="alertdialog" aria-modal="true" aria-labelledby="programEditorLeaveQuestion">
            <p id="programEditorLeaveQuestion"></p>
            <div class="leaveActions">
                <button id="programEditorLeaveKeep" class="secondaryButton" type="button" data-i18n="codeEditor.keepEditing">Keep editing</button>
                <button id="programEditorLeaveDiscard" class="secondaryButton" type="button" data-i18n="codeEditor.dontApply">Don’t apply</button>
                <button id="programEditorLeaveApply" class="applyButton" type="button" data-i18n="codeEditor.apply">Apply</button>
            </div>
        </div>
    </div>`;

export function createProgramEditor({ root, host, storage = globalThis.localStorage }) {
    root.classList.add('programEditor');
    root.innerHTML = markup;
    translateTree(root);
    const $ = (selector) => root.querySelector(selector);

    const session = createEditorSession();
    const themeCompartment = new Compartment();
    let view = null;
    let kind = 'cpp';
    let title = '';
    let target = null;
    // Write it in C++: the Python program the C++ version is written beside, { kind, source }, or null.
    let companion = null;
    // What the project said of the source: whether it is a model's program (not a tuning objective), and the values its inputs have in
    // the model now, for Check program.
    let context = { program: false, checkInputs: {} };
    let diagnostics = [];
    let validationSequence = 0;
    // The marks the last check drew, with the code they are for: what a superseded check gives back, so one answering late never wipes
    // the marks of the check after it.
    let lastMarks = { doc: null, marks: [] };
    // On the next microtask: it may be asked for from inside an update of the editor (a keystroke's ports), where dispatching is refused.
    function relint() {
        queueMicrotask(() => {
            if (!view) return;
            view.dispatch({ effects: relintEffect.of(null) });
            forceLinting(view);
        });
    }
    let lastDirty = false;
    let blankTemplates = [];
    let programKind = 'relationship';
    // What lint and Check last found, each for the source it looked at; reported to the card together.
    let lintResult = { source: null, problems: [] };
    // What Test last found, for the source it ran: whether it passed, and its problems with their lines.
    let testResult = { source: null, ok: false, problems: [] };
    function reportStatus() {
        const source = session.source;
        const problems = [
            ...(lintResult.source === source ? lintResult.problems : []),
            ...(testResult.source === source && !testResult.ok ? testResult.problems.map(({ line, message }) => ({ line, message })) : [])
        ];
        host.reportStatus?.({ kind, source, problems, checkPassed: testResult.source === source && testResult.ok && !problems.length });
    }

    // ---- Theme (kept in the app's settings under the existing konjugate.providerEditor.* keys) --------------------------------------
    const read = (key) => { try { return storage?.getItem(key) ?? null; } catch { return null; } };
    const write = (key, value) => { try { storage?.setItem(key, value); } catch { /* settings not kept */ } };
    const storedThemeId = read('konjugate.providerEditor.themeId');
    let activeThemeId = storedThemeId && (storedThemeId === 'custom' || themePresets[storedThemeId]) ? storedThemeId : defaultThemeId;
    let customColors = {};
    try { customColors = JSON.parse(read('konjugate.providerEditor.customColors') ?? '{}') ?? {}; } catch { customColors = {}; }
    const activeTheme = () => (activeThemeId === 'custom' ? themeFromCustomColors(customColors) : themePresets[activeThemeId]);

    $('#programEditorTheme').replaceChildren(
        ...Object.entries(themePresets).map(([id, preset]) => new Option(preset.label, id)),
        new Option(t('codeEditor.customTheme'), 'custom'));
    $('#programEditorTheme').value = activeThemeId;
    $('#programEditorThemeColors').replaceChildren(...[...customThemeFields, ...customTokenFields].map((field) => {
        const label = document.createElement('label');
        const input = Object.assign(document.createElement('input'), { type: 'color', id: `programEditorThemeColor-${field}` });
        input.dataset.themeField = field;
        label.append(Object.assign(document.createElement('span'), { textContent: themeLabels[field] ?? field }), input);
        return label;
    }));
    function applyActiveTheme() {
        view?.dispatch({ effects: themeCompartment.reconfigure(buildThemeExtensions(activeTheme())) });
        $('#programEditorThemeColors').hidden = activeThemeId !== 'custom';
        if (activeThemeId === 'custom') {
            const theme = activeTheme();
            for (const field of customThemeFields) $(`#programEditorThemeColor-${field}`).value = theme.chrome[field];
            for (const field of customTokenFields) $(`#programEditorThemeColor-${field}`).value = theme.tokens[field];
        }
    }
    $('#programEditorTheme').addEventListener('change', (event) => {
        const next = event.target.value;
        // The first time Custom is chosen, it starts from the preset being looked at.
        if (next === 'custom' && Object.keys(customColors).length === 0) {
            const seed = activeTheme();
            customColors = { ...seed.chrome, ...seed.tokens };
            write('konjugate.providerEditor.customColors', JSON.stringify(customColors));
        }
        activeThemeId = next;
        write('konjugate.providerEditor.themeId', activeThemeId);
        applyActiveTheme();
    });
    $('#programEditorThemeColors').addEventListener('input', (event) => {
        const field = event.target.dataset.themeField;
        if (!field) return;
        customColors = { ...customColors, [field]: event.target.value };
        write('konjugate.providerEditor.customColors', JSON.stringify(customColors));
        applyActiveTheme();
    });
    const toggleMenu = (open = $('#programEditorMenu').hidden) => {
        $('#programEditorMenu').hidden = !open;
        $('#programEditorMore').setAttribute('aria-expanded', String(open));
    };
    $('#programEditorMore').addEventListener('click', () => toggleMenu());
    root.addEventListener('pointerdown', (event) => {
        if (!$('#programEditorMenu').hidden && !event.target.closest('#programEditorMenu, #programEditorMore')) toggleMenu(false);
    });

    // ---- The side panel: Ports (docs/proposals/codeEditor.md, "Ports: the program in its model") -----------------------------------
    // What the project says of the program's bindings ({ bindings, outputs }, portsTable.mjs), the engine's description of the source,
    // the last one that loaded (shown greyed while the source does not), and the port asked for.
    let portContext = { bindings: [], outputs: [] };
    let description = null;
    let lastGoodDescription = null;
    let lastGoodSource = null;
    let portsNote = '';
    let portsStale = false;
    let selectedPort = null;
    let revealPortOnDescription = false;
    let describeSequence = 0;
    let pickerPort = null;
    let portProblems = [];
    let lastPortProblems = '';
    // What the code is marked with now, by line (overlapping marks show only the strongest; a test reads every one here).
    let shownMarks = [];
    let bindingNote = '';
    let describeTimer = null;
    const describeCache = new Map();
    const side = $('#programEditorSide');
    let sideFolded = read('konjugate.providerEditor.sideFolded') === '1';
    const storedWidth = Number(read('konjugate.providerEditor.sideWidth'));
    let sideWidth = Number.isFinite(storedWidth) && storedWidth >= 200 ? storedWidth : 300;

    function showSide(shown) {
        side.hidden = !shown || sideFolded;
        $('#programEditorUnfold').hidden = !shown || !sideFolded;
        side.style.width = `${sideWidth}px`;
    }
    $('#programEditorFold').addEventListener('click', () => { sideFolded = true; write('konjugate.providerEditor.sideFolded', '1'); showSide(sideShown()); });
    $('#programEditorUnfold').addEventListener('click', () => { sideFolded = false; write('konjugate.providerEditor.sideFolded', '0'); showSide(sideShown()); });
    $('#programEditorSideResize').addEventListener('pointerdown', (event) => {
        const handle = event.currentTarget;
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startWidth = side.getBoundingClientRect().width;
        const move = (moveEvent) => {
            const limit = Math.max(200, root.getBoundingClientRect().width - 240);
            sideWidth = Math.round(Math.min(limit, Math.max(200, startWidth + startX - moveEvent.clientX)));
            side.style.width = `${sideWidth}px`;
        };
        const end = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', end);
            write('konjugate.providerEditor.sideWidth', String(sideWidth));
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', end);
    });
    const sideShown = () => context.program || context.objective;

    function renderPorts() {
        if (context.objective) { renderObjectivePorts(); return; }
        const shown = description ?? (portsStale ? lastGoodDescription ?? sourcePorts(kind, session.source) : null);
        const { rows } = portsTable(shown, portContext);
        // A port's problem in the model (a unit that does not convert, nothing bound and no default), underlined where it is declared.
        const underlined = rows.filter((row) => row.state === 'problem' && row.line).map((row) => `${row.line}|${row.note}`).join('\n');
        portProblems = rows.filter((row) => row.state === 'problem' && row.line).map((row) => ({ line: row.line, message: `${row.key}: ${row.note}` }));
        if (underlined !== lastPortProblems) {
            lastPortProblems = underlined;
            relint();
        }
        const note = $('#programEditorPortsNote');
        const noteText = [bindingNote, portsNote].filter(Boolean).join(' ');
        note.hidden = !noteText;
        note.textContent = noteText;
        const canBind = Boolean(host.bind) && Array.isArray(portContext.candidates);
        const list = $('#programEditorPortsList');
        list.classList.toggle('stale', Boolean(portsStale && shown));
        list.replaceChildren(...rows.map((row) => {
            const item = document.createElement('div');
            item.className = `portRow ${row.group} ${row.state}${row.key === selectedPort ? ' selected' : ''}`;
            item.setAttribute('role', 'listitem');
            item.dataset.port = row.key;
            item.dataset.group = row.group;
            if (row.line) {
                item.dataset.line = String(row.line);
                item.title = t('codeEditor.line', { line: String(row.line) });
            }
            const head = document.createElement('div');
            head.className = 'portHead';
            head.append(
                Object.assign(document.createElement('span'), { className: 'portTag', textContent: row.tag }),
                Object.assign(document.createElement('span'), { className: 'portKey', textContent: row.key }),
                Object.assign(document.createElement('span'), { className: 'portUnit', textContent: row.unit }));
            item.append(head);
            const boundText = row.group === 'output' ? (row.bound ? `→ ${row.bound}${row.part ? ` · ${row.part}` : ''}` : '') : (row.bound ?? '');
            const value = formatPortValue(row.value);
            const bindable = canBind && row.group === 'input';
            if (boundText || value || bindable) {
                const detail = document.createElement('div');
                detail.className = 'portDetail';
                // An input's binding is chosen here: its "bound to" opens the choices.
                const bound = bindable
                    ? Object.assign(document.createElement('button'), { type: 'button', className: `portBound portBindButton${row.bound ? '' : ' unbound'}${!row.bound && row.state === 'problem' ? ' missing' : ''}`,
                        textContent: row.bound ?? t('codeEditor.notBound'), title: t('codeEditor.chooseReads', { key: row.key }) })
                    : Object.assign(document.createElement('span'), { className: 'portBound', textContent: boundText });
                if (bindable) { bound.dataset.bindPort = row.key; bound.setAttribute('aria-expanded', String(pickerPort === row.key)); }
                detail.append(bound, Object.assign(document.createElement('span'), { className: 'portValue', textContent: value, title: exactTitle(row.value, value) }));
                item.append(detail);
            }
            if (row.note) item.append(Object.assign(document.createElement('div'), { className: 'portNote', textContent: row.note }));
            if (canBind && row.group === 'stale' && row.tag === 'IN') {
                const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'portUnbindButton linkButton', textContent: t('codeEditor.removeBinding') });
                remove.dataset.unbindPort = row.key;
                item.append(remove);
            }
            if (bindable && pickerPort === row.key) item.append(portPicker(row));
            return item;
        }));
        if (!rows.length && !portsNote) list.append(Object.assign(document.createElement('p'), { className: 'portsEmpty', textContent: t('codeEditor.noPorts') }));
        list.querySelector('.portRow.selected')?.scrollIntoView({ block: 'nearest' });
    }
    // The choices for an input: what converts to its unit first, what does not listed but not offered (with the reason), and, when it is
    // bound, Not bound.
    function portPicker(row) {
        const picker = document.createElement('div');
        picker.className = 'portPicker';
        picker.setAttribute('role', 'listbox');
        picker.setAttribute('aria-label', t('codeEditor.whatReads', { key: row.key }));
        const option = (value, label, note, { enabled = true, current = false } = {}) => {
            const button = Object.assign(document.createElement('button'), { type: 'button', className: `portChoice${current ? ' current' : ''}`, disabled: !enabled });
            button.dataset.choice = value;
            button.setAttribute('role', 'option');
            button.setAttribute('aria-selected', String(current));
            button.append(Object.assign(document.createElement('span'), { className: 'portChoiceLabel', textContent: label }));
            if (note) button.append(Object.assign(document.createElement('span'), { className: 'portChoiceNote', textContent: note }));
            if (!enabled) button.title = note;
            return button;
        };
        const choices = portBindingChoices(row.unit, portContext.candidates);
        if (row.bound) picker.append(option('', t('codeEditor.notBoundChoice'), t('codeEditor.readsNothing')));
        picker.append(...choices.map((choice) => option(choice.value, `${choice.label}${choice.unit ? ` · ${choice.unit}` : ''}`, choice.note,
            { enabled: choice.compatible, current: choice.value === row.choice })));
        if (!choices.length) picker.append(Object.assign(document.createElement('p'), { className: 'portsEmpty', textContent: t('codeEditor.nothingToBind') }));
        return picker;
    }
    async function bindPort(key, value) {
        pickerPort = null;
        bindingNote = t('codeEditor.binding');
        renderPorts();
        let answer;
        try { answer = await host.bind(key, value, target); } catch (error) { answer = { applied: false, error: localizedMessage(error) }; }
        if (answer?.applied) {
            portContext = { bindings: answer.ports?.bindings ?? [], outputs: answer.ports?.outputs ?? [], candidates: answer.ports?.candidates ?? [] };
            if (answer.checkInputs) context = { ...context, checkInputs: answer.checkInputs };
            bindingNote = '';
        } else {
            bindingNote = `${t('codeEditor.notBoundBecause')} ${answer?.error ?? t('codeEditor.projectRefused')}`;
        }
        renderPorts();
    }

    // A click on a port goes to the line that declares it; its "bound to" opens its choices.
    $('#programEditorPortsList').addEventListener('click', (event) => {
        const choice = event.target.closest('.portChoice');
        if (choice) {
            const key = choice.closest('.portRow').dataset.port;
            bindPort(key, choice.dataset.choice || null);
            return;
        }
        const bindButton = event.target.closest('.portBindButton');
        if (bindButton) {
            pickerPort = pickerPort === bindButton.dataset.bindPort ? null : bindButton.dataset.bindPort;
            renderPorts();
            return;
        }
        const unbind = event.target.closest('.portUnbindButton');
        if (unbind) { bindPort(unbind.dataset.unbindPort, null); return; }
        if (event.target.closest('.portPicker')) return;
        const row = event.target.closest('.portRow');
        if (!row) return;
        selectedPort = row.dataset.port;
        for (const other of $('#programEditorPortsList').querySelectorAll('.portRow')) other.classList.toggle('selected', other === row);
        if (row.dataset.line) goToLine(Number(row.dataset.line));
    });

    // The engine reads the program after a pause in typing, once per source (its answers kept by the source and the values it starts
    // from); an answer for a source since changed is dropped.
    function scheduleDescribe(delay = 900) {
        clearTimeout(describeTimer);
        if (!context.program) return;
        const source = session.source;
        if (programSourceVersion(kind, source) === 1 || !host.describe) {
            description = null;
            portsStale = false;
            portsNote = programSourceVersion(kind, source) === 1
                ? t('codeEditor.olderFormatPorts')
                : '';
            renderPorts();
            return;
        }
        describeTimer = setTimeout(() => describe(source), delay);
    }
    async function describe(source) {
        const sequence = ++describeSequence;
        const inputs = context.checkInputs ?? {};
        const cacheKey = `${kind}|${lintHash(source)}|${lintHash(JSON.stringify(inputs))}`;
        let answer = describeCache.get(cacheKey);
        if (!answer) {
            // Until the engine answers, the ports as the code declares them.
            if (!lastGoodDescription) { description = sourcePorts(kind, source); portsNote = ''; renderPorts(); }
            try { answer = await host.describe(source, kind, inputs); } catch (error) { answer = { available: false, reason: `${t('codeEditor.portsUnread')} ${localizedMessage(error)}` }; }
            if (answer?.available && (answer.ok || answer.problems?.length)) {
                describeCache.set(cacheKey, answer);
                while (describeCache.size > 16) describeCache.delete(describeCache.keys().next().value);
            }
        }
        if (answer?.superseded || sequence !== describeSequence || source !== session.source) return;
        if (!answer?.available) {
            // No engine to read it here: its ports as the code declares them, without its memory and clock.
            description = sourcePorts(kind, source);
            portsStale = false;
            portsNote = `${answer?.reason ?? t('codeEditor.noEngineHere')} ${t('codeEditor.portsFromCode')}`;
        } else if (answer.ok) {
            description = answer;
            lastGoodDescription = answer;
            lastGoodSource = source;
            portsStale = false;
            portsNote = '';
        } else {
            description = null;
            portsStale = true;
            const first = answer.problems?.[0];
            const problem = first ? `${first.message}${first.line ? ` (${t('codeEditor.lineLower', { line: String(first.line) })})` : ''}` : t('codeEditor.doesNotLoad');
            portsNote = lastGoodDescription
                ? `${t('codeEditor.doesNotLoadLast')} ${problem}`
                : `${t('codeEditor.doesNotLoadAsIs')} ${problem}`;
        }
        renderPorts();
        if (revealPortOnDescription && description) {
            revealPortOnDescription = false;
            const row = [...(description.inputs ?? []), ...(description.outputs ?? [])].find((port) => port.key === selectedPort);
            if (row?.line) goToLine(row.line);
        }
    }

    // ---- Apply state -------------------------------------------------------------------------------------------------------------
    function refreshApplyState() {
        const state = session.applyState;
        const button = $('#programEditorApply');
        button.disabled = state === 'clean' || state === 'applying';
        button.classList.toggle('applyFailed', state === 'failed');
        button.textContent = state === 'applying' ? t('codeEditor.applying') : state === 'failed' ? t('codeEditor.applyFailed') : companion ? t('codeEditor.writeInCpp.use') : t('codeEditor.apply');
        button.title = state === 'failed' ? session.failure : companion ? t('codeEditor.writeInCpp.useTitle') : t('codeEditor.applyTitle');
        $('#programEditorApplyFailure').hidden = state !== 'failed';
        $('#programEditorApplyFailure').textContent = state === 'failed' ? `${t('codeEditor.notApplied')} ${session.failure}` : '';
        root.dataset.applyState = state;
        if (session.dirty !== lastDirty) {
            lastDirty = session.dirty;
            host.dirtyChanged?.(lastDirty);
        }
    }

    async function apply() {
        const source = session.beginApply();
        if (source === null) return session.applyState !== 'failed';
        refreshApplyState();
        let result;
        try { result = await host.apply(source, target); } catch (error) { result = { applied: false, error: localizedMessage(error) || t('codeEditor.applyRequestFailed') }; }
        session.finishApply(result);
        refreshApplyState();
        return Boolean(result?.applied);
    }
    $('#programEditorApply').addEventListener('click', () => apply());
    root.addEventListener('keydown', (event) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            event.stopPropagation();
            apply();
        }
        if (event.key === 'Escape' && !$('#programEditorLeave').hidden) {
            event.preventDefault();
            answerLeave('keep');
        }
    });

    // ---- Leaving: "Apply your changes to Heater's program?" ----------------------------------------------------------------------
    let leaveResolver = null;
    function askLeave() {
        $('#programEditorLeaveQuestion').textContent = leaveQuestion(title);
        $('#programEditorLeave').hidden = false;
        $('#programEditorLeaveApply').focus();
        return new Promise((resolve) => { leaveResolver = resolve; });
    }
    function answerLeave(answer) {
        $('#programEditorLeave').hidden = true;
        const resolve = leaveResolver;
        leaveResolver = null;
        resolve?.(answer);
        if (answer === 'keep') view?.focus();
    }
    $('#programEditorLeaveKeep').addEventListener('click', () => answerLeave('keep'));
    $('#programEditorLeaveDiscard').addEventListener('click', () => answerLeave('discard'));
    $('#programEditorLeaveApply').addEventListener('click', () => answerLeave('apply'));

    let leaving = null;
    // Whether the editor may go (asking first when there are unsaved changes). A second request while the question is up gets the same
    // answer.
    function mayLeave() {
        if (leaving) return leaving;
        leaving = confirmLeave(session, {
            ask: askLeave,
            apply: async (source) => {
                refreshApplyState();
                let result;
                try { result = await host.apply(source, target); } catch (error) { result = { applied: false, error: localizedMessage(error) }; }
                return result;
            }
        }).finally(() => { leaving = null; refreshApplyState(); });
        return leaving;
    }
    // The × of the window or panel, or the project window closing: true when the editor closed.
    async function requestClose() {
        if (!await mayLeave()) return false;
        closeNow();
        return true;
    }
    function closeNow() {
        session.load(session.source); // Nothing is left unsaved once it has gone.
        refreshApplyState();
        host.close();
    }
    // Cancel: close without applying.
    $('#programEditorCancel').addEventListener('click', () => closeNow());

    // ---- Lint ----------------------------------------------------------------------------------------------------------------------
    function showProblemCount(text, state) {
        const button = $('#programEditorProblems');
        button.textContent = text;
        button.classList.toggle('valid', state === 'valid');
        button.classList.toggle('invalid', state === 'invalid');
        button.classList.toggle('warning', state === 'warning');
        button.disabled = state !== 'invalid' && state !== 'warning';
    }
    async function sourceLinter(editorView) {
        const source = editorView.state.doc.toString();
        const sequence = ++validationSequence;
        let result;
        try { result = await host.validate(source, kind); } catch (error) { result = { valid: null, message: `${t('codeEditor.couldNotCheck')} ${localizedMessage(error)}` }; }
        // A newer keystroke or check superseded this request: what is drawn stays.
        if (sequence !== validationSequence || result?.superseded) return lastMarks.doc === editorView.state.doc ? lastMarks.marks : [];
        const lineCount = editorView.state.doc.lines;
        // Test's problems for this exact source, underlined where they are.
        const wholeLine = (number) => {
            const line = editorView.state.doc.line(number);
            return { from: line.from + (line.text.length - line.text.trimStart().length), to: line.to };
        };
        const fromTest = [
            ...(testResult.source === source ? testDiagnostics : [])
                .filter((problem) => problem.line >= 1 && problem.line <= lineCount)
                .map((problem) => ({ ...wholeLine(problem.line), severity: 'error', message: `${t('codeEditor.fromTest')} ${problem.message}` })),
            ...(context.program ? portProblems : [])
                .filter((problem) => problem.line >= 1 && problem.line <= lineCount)
                .map((problem) => ({ ...wholeLine(problem.line), severity: 'warning', message: `${t('codeEditor.inTheModel')} ${problem.message}` }))
        ];
        if (result?.valid === null || result?.valid === undefined) {
            diagnostics = [];
            showProblemCount(result?.message ?? '', 'unknown');
            shownMarks = fromTest.map((mark) => ({ line: editorView.state.doc.lineAt(mark.from).number, severity: mark.severity, message: mark.message }));
            lastMarks = { doc: editorView.state.doc, marks: fromTest };
            return fromTest;
        }
        diagnostics = result.diagnostics ?? [];
        showMissingPackages(result);
        lintResult = { source, problems: result.valid ? [] : (diagnostics.length ? diagnostics.filter((diagnostic) => diagnostic.severity !== 'info' && diagnostic.severity !== 'warning') : [{ line: null, message: t('codeEditor.hasProblem') }]).map((diagnostic) => ({ line: diagnostic.line ?? null, message: diagnostic.message })) };
        reportStatus();
        // Hints (an input never read) are underlined but are not problems.
        const counted = diagnostics.filter((diagnostic) => diagnostic.severity !== 'info').length || (result.valid ? 0 : 1);
        showProblemCount(counted ? problemCountText(counted) : problemCountText(0), !result.valid ? 'invalid' : counted ? 'warning' : 'valid');
        const marks = [...diagnostics
            .filter((diagnostic) => diagnostic.line >= 1 && diagnostic.line <= lineCount)
            .map((diagnostic) => {
                const line = editorView.state.doc.line(diagnostic.line);
                const from = Math.min(line.to, line.from + Math.max(0, (diagnostic.column ?? 1) - 1));
                const to = Number.isInteger(diagnostic.endColumn) ? Math.min(line.to, Math.max(from + 1, line.from + diagnostic.endColumn - 1)) : line.to;
                return { from, to, severity: diagnostic.severity ?? 'error', message: diagnostic.message };
            }), ...fromTest];
        shownMarks = marks.map((mark) => ({ line: editorView.state.doc.lineAt(mark.from).number, severity: mark.severity, message: mark.message }));
        lastMarks = { doc: editorView.state.doc, marks };
        return marks;
    }
    // A module the program imports that the Python used lacks: said, with Install for each where it goes into Konjugate's Python.
    let installingPackages = false;
    function showMissingPackages(result) {
        if (installingPackages) return;
        const missing = kind === 'python' ? (result?.missingModules ?? []) : [];
        const bar = $('#programEditorPackages');
        // What was just installed stays said once the check that follows finds nothing missing.
        if (!missing.length && bar.dataset.installed === 'true') return;
        bar.dataset.installed = 'false';
        bar.hidden = !missing.length;
        if (!missing.length) return;
        const canInstall = Boolean(result.canInstall && host.installPackages);
        const names = missing.map((entry) => entry.module);
        $('#programEditorPackagesText').textContent = t(canInstall ? 'codeEditor.python.missingInstall' : 'codeEditor.python.missingOwn', { modules: joinList(names), count: names.length });
        const packages = [...new Set(missing.map((entry) => entry.package))].slice(0, 4);
        const button = (text, action) => {
            const element = document.createElement('button');
            element.type = 'button';
            element.className = 'linkButton';
            element.textContent = text;
            element.addEventListener('click', action);
            return element;
        };
        $('#programEditorPackagesActions').replaceChildren(
            ...(canInstall ? packages.map((name) => button(t('codeEditor.python.install', { package: name }), () => installMissing([name]))) : []),
            // A person whose own Python has them already: that one back, rather than installing again.
            ...(canInstall && result.computerHas && host.useComputerPython ? [button(t('codeEditor.python.useComputer'), useComputerPython)] : []));
    }
    async function useComputerPython() {
        $('#programEditorPackagesActions').replaceChildren();
        try {
            await host.useComputerPython();
            $('#programEditorPackages').dataset.installed = 'true';
            $('#programEditorPackagesText').textContent = t('codeEditor.python.usingComputer');
        } catch (error) {
            $('#programEditorPackagesText').textContent = localizedMessage(error);
        }
        if (view) view.dispatch({ effects: relintEffect.of(null) });
    }
    async function installMissing(packages) {
        installingPackages = true;
        $('#programEditorPackagesActions').replaceChildren();
        $('#programEditorPackagesText').textContent = t('codeEditor.python.installing', { packages: joinList(packages) });
        let answer;
        try { answer = await host.installPackages(packages); } catch (error) { answer = { ok: false, message: localizedMessage(error) }; }
        installingPackages = false;
        if (!answer?.ok) {
            $('#programEditorPackagesText').textContent = t('codeEditor.python.installFailed', { packages: joinList(packages), reason: answer?.message || '' });
            return;
        }
        $('#programEditorPackages').dataset.installed = 'true';
        $('#programEditorPackagesText').textContent = t('codeEditor.python.installed', {
            packages: joinList((answer.installed ?? []).filter((entry) => entry.requested).map((entry) => `${entry.name} ${entry.version}`)) || joinList(packages)
        });
        if (view) view.dispatch({ effects: relintEffect.of(null) });
    }

    // The problem count moves the cursor to the first problem.
    $('#programEditorProblems').addEventListener('click', () => {
        const first = diagnostics.find((diagnostic) => diagnostic.line >= 1 && diagnostic.severity !== 'info') ?? diagnostics.find((diagnostic) => diagnostic.line >= 1);
        if (first) goToLine(first.line, first.column);
    });

    function goToLine(lineNumber, column = 1) {
        if (!view) return;
        const line = view.state.doc.line(Math.min(Math.max(1, Math.round(lineNumber)), view.state.doc.lines));
        const position = Math.min(line.to, line.from + Math.max(0, (column ?? 1) - 1));
        view.dispatch({ selection: EditorSelection.cursor(position), effects: EditorView.scrollIntoView(position, { y: 'center' }) });
        view.focus();
    }

    // ---- A tuning objective (docs/proposals/codeEditor.md, "Tuning objectives"): its keys and what the tuning card binds them to -------
    function renderObjectivePorts() {
        const note = $('#programEditorPortsNote');
        note.hidden = false;
        note.textContent = t('codeEditor.objectiveKeysNote');
        $('#programEditorPortsList').classList.remove('stale');
        $('#programEditorPortsList').replaceChildren(...context.objectivePorts.map((port) => {
            const item = document.createElement('div');
            item.className = `portRow objective ${port.bound ? 'ok' : 'problem'}`;
            item.dataset.port = port.key;
            const head = document.createElement('div');
            head.className = 'portHead';
            head.append(Object.assign(document.createElement('span'), { className: 'portTag', textContent: 'KEY' }), // i18n-ignore: a tag beside IN and OUT, written as in code, not a word
                Object.assign(document.createElement('span'), { className: 'portKey', textContent: port.key }),
                Object.assign(document.createElement('span'), { className: 'portUnit', textContent: port.kindWord }));
            const detail = document.createElement('div');
            detail.className = 'portDetail';
            detail.append(Object.assign(document.createElement('span'), { className: 'portBound', textContent: port.bound ?? t('codeEditor.notBound') }),
                Object.assign(document.createElement('span'), { className: 'portValue', textContent: `${port.reads}("${port.key}")` }));
            item.append(head, detail);
            if (!port.bound) item.append(Object.assign(document.createElement('div'), { className: 'portNote', textContent: t('codeEditor.bindInTuning') }));
            return item;
        }));
        if (!context.objectivePorts.length) $('#programEditorPortsList').append(Object.assign(document.createElement('p'), { className: 'portsEmpty', textContent: t('codeEditor.noKeys') }));
    }

    // ---- The program's format, and Convert -----------------------------------------------------------------------------------------
    function refreshFormat() {
        const source = session.source;
        const version = context.program ? programSourceVersion(kind, source) : 2;
        const older = context.program && version === 1;
        $('#programEditorFormat').textContent = context.objective ? `${formatLabel(kind, 2, false)} · ${t('codeEditor.objective')}` : formatLabel(kind, version, context.program);
        $('#programEditorConvert').hidden = !older;
        $('#programEditorFormatNotice').hidden = !older;
        $('#programEditorFormatNoticeText').textContent = older ? olderFormatNotice() : '';
        const testable = context.objective ? Boolean(host.testObjective) : context.program && !older && Boolean(host.test);
        for (const part of root.querySelectorAll('[data-test-part="program"]')) part.hidden = Boolean(context.objective);
        $('#programEditorObjectiveTest').hidden = !context.objective;
        $('#programEditorTest').hidden = !testable;
        root.querySelector('[data-side-tab="test"]').hidden = !testable;
        if (!testable && activeSideTab === 'test') showSideTab('ports');
    }
    // A program in place of the one in the editor, shown before anything changes: Convert's version 2 program, or a template or example.
    // Using it replaces the source in one edit, which undo takes back in one step.
    let pendingReplacement = null;
    function showReplacement({ source, summary, notes = [], afterHeading, acceptLabel }) {
        if (!view) return;
        pendingReplacement = source;
        $('#programEditorConvertBefore').textContent = view.state.doc.toString();
        $('#programEditorConvertAfter').textContent = source;
        $('#programEditorConvertSummary').textContent = summary;
        $('#programEditorConvertNotes').replaceChildren(...notes.map((note) => Object.assign(document.createElement('li'), { textContent: note })));
        $('#programEditorConvertAfterHeading').textContent = afterHeading;
        $('#programEditorConvertAccept').textContent = acceptLabel;
        $('#programEditorConvertPanel').hidden = false;
    }
    function showConversion() {
        if (!view) return;
        const converted = convertProgramToVersion2(kind, view.state.doc.toString());
        showReplacement({
            source: converted.source,
            summary: converted.complete
                ? t('codeEditor.convertedComplete')
                : t('codeEditor.convertedPartly'),
            notes: converted.notes, afterHeading: t('codeEditor.converted'), acceptLabel: t('codeEditor.useConverted')
        });
    }
    $('#programEditorConvert').addEventListener('click', showConversion);
    $('#programEditorNoticeConvert').addEventListener('click', showConversion);
    $('#programEditorConvertCancel').addEventListener('click', () => { $('#programEditorConvertPanel').hidden = true; pendingReplacement = null; });
    $('#programEditorConvertAccept').addEventListener('click', () => {
        if (!view || pendingReplacement === null) return;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: pendingReplacement } });
        $('#programEditorConvertPanel').hidden = true;
        pendingReplacement = null;
        view.focus();
    });

    // ---- Template ▾: a blank template from the program's bindings, or a worked example (docs/proposals/codeEditor.md, "Starting a
    // program") ------------------------------------------------------------------------------------------------------------------------
    // A worked example's name and description in the reader's language (the catalog's English is the generated file's, held so by
    // tests/i18nSharedText.test.mjs), or as generated for one the catalog does not have yet.
    const exampleText = (example, field) => {
        const key = `codeEditor.example.${example.id}.${field}`;
        const text = t(key);
        return text === key ? example[field] : text;
    };
    function templateChoices() {
        const language = kind === 'python' ? 'python' : 'cpp';
        return [
            ...blankTemplates.map((template) => ({ ...template, group: 'Blank' })), // i18n-ignore: a group's id; its heading is t('codeEditor.blank')
            ...programExamples.filter((example) => example.kind === programKind && example.sources[language])
                .map((example) => ({ id: example.id, label: exampleText(example, 'label'), description: exampleText(example, 'description'), source: example.sources[language], group: 'Examples' })) // i18n-ignore: a group's id; its heading is t('codeEditor.examples')
        ];
    }
    function renderTemplateMenu() {
        const menu = $('#programEditorTemplateMenu');
        const choices = templateChoices();
        menu.replaceChildren(...['Blank', 'Examples'].flatMap((group) => {
            const items = choices.filter((choice) => choice.group === group);
            if (!items.length) return [];
            return [Object.assign(document.createElement('h4'), { textContent: t(group === 'Blank' ? 'codeEditor.blank' : 'codeEditor.examples') }), ...items.map((choice) => {
                const item = Object.assign(document.createElement('button'), { type: 'button', className: 'templateChoice' });
                // Its own attribute: the page around the web edition's panel has the component library's data-template-id.
                item.dataset.programTemplate = choice.id;
                item.setAttribute('role', 'menuitem');
                item.append(Object.assign(document.createElement('span'), { className: 'templateChoiceLabel', textContent: choice.label }),
                    Object.assign(document.createElement('span'), { className: 'templateChoiceNote', textContent: choice.description ?? '' }));
                return item;
            })];
        }));
    }
    function showTemplateMenu(open) {
        if (open) renderTemplateMenu();
        $('#programEditorTemplateMenu').hidden = !open;
        $('#programEditorTemplates').setAttribute('aria-expanded', String(open));
    }
    $('#programEditorTemplates').addEventListener('click', () => showTemplateMenu($('#programEditorTemplateMenu').hidden));
    root.addEventListener('pointerdown', (event) => {
        if (!$('#programEditorTemplateMenu').hidden && !event.target.closest('#programEditorTemplateMenu, #programEditorTemplates')) showTemplateMenu(false);
    });
    $('#programEditorTemplateMenu').addEventListener('click', (event) => {
        const item = event.target.closest('[data-program-template]');
        if (!item || !view) return;
        const choice = templateChoices().find((candidate) => candidate.id === item.dataset.programTemplate);
        showTemplateMenu(false);
        if (!choice) return;
        // An empty program takes it at once; one with code shows the two side by side first.
        if (!view.state.doc.toString().trim()) {
            view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: choice.source } });
            view.focus();
            return;
        }
        showReplacement({
            source: choice.source,
            summary: t(choice.group === 'Examples' ? 'codeEditor.replaceWithExample' : 'codeEditor.replaceWithTemplate', { name: choice.label }),
            afterHeading: choice.label, acceptLabel: t(choice.group === 'Examples' ? 'codeEditor.useExample' : 'codeEditor.useTemplate')
        });
    });

    // ---- Test (docs/proposals/codeEditor.md, "Test: run it where you write it") --------------------------------------------------------
    // The inputs are the model's values now, editable and not saved; Reset brings the model's back. Run once evaluates once after
    // initialize(), with the standard checks; Step N then advances and evaluates N times, the inputs held, at the clock's period or the
    // model's step.
    let activeSideTab = 'ports';
    let testValues = {};
    let testTime = 0;
    let stepSizeTouched = false;
    let lastTrace = null;
    let testDiagnostics = [];
    function showSideTab(tab) {
        activeSideTab = tab;
        for (const button of root.querySelectorAll('[data-side-tab]')) button.classList.toggle('active', button.dataset.sideTab === tab);
        for (const panel of root.querySelectorAll('[data-side-panel]')) panel.hidden = panel.dataset.sidePanel !== tab;
        if (tab === 'test') renderTestInputs();
    }
    for (const button of root.querySelectorAll('[data-side-tab]')) button.addEventListener('click', () => showSideTab(button.dataset.sideTab));

    // The inputs of the source as it is now: the engine's description when it is of this source, else as the code declares them.
    const declaredForTest = () => (lastGoodDescription && lastGoodSource === session.source ? lastGoodDescription : sourcePorts(kind, session.source)).inputs ?? [];
    const clockOf = () => lastGoodDescription?.clock ?? null;
    function defaultStepSize() {
        const clock = clockOf();
        if (clock?.period) return clock.period;
        return context.modelStep ?? 0.01;
    }
    function renderTestInputs() {
        const rows = testInputs(declaredForTest(), context.checkInputs ?? {});
        const container = $('#programEditorTestInputs');
        const field = (key, label, unit, value, title) => {
            const row = document.createElement('label');
            row.className = 'testInput';
            row.title = title;
            const input = Object.assign(document.createElement('input'), { type: 'number', step: 'any', value: String(value) });
            input.dataset.testInput = key;
            row.append(Object.assign(document.createElement('span'), { className: 'testInputKey', textContent: label }), input,
                Object.assign(document.createElement('span'), { className: 'testInputUnit', textContent: unit }));
            return row;
        };
        container.replaceChildren(
            ...rows.map((row) => field(row.key, row.key, row.unit, row.key in testValues ? testValues[row.key] : row.value,
                row.fromModel ? t('codeEditor.valueInModel') : t('codeEditor.notBoundDefault'))),
            field('__time', 't', 's', testTime, t('codeEditor.startTime')));
        if (!stepSizeTouched) $('#programEditorStepSize').value = String(defaultStepSize());
        const clock = clockOf();
        $('#programEditorTestHold').textContent = clock
            ? (clock.period ? t('codeEditor.holdClockPeriod', { period: formatCell(clock.period) }) : t('codeEditor.holdClock'))
            : t('codeEditor.holdStep');
    }
    $('#programEditorTestInputs').addEventListener('input', (event) => {
        const key = event.target.dataset.testInput;
        if (!key) return;
        const value = Number(event.target.value);
        if (!Number.isFinite(value)) return;
        if (key === '__time') testTime = value;
        else testValues[key] = value;
    });
    $('#programEditorStepSize').addEventListener('input', () => { stepSizeTouched = true; });
    $('#programEditorTestReset').addEventListener('click', () => {
        testValues = {};
        testTime = 0;
        stepSizeTouched = false;
        renderTestInputs();
    });

    function renderTestTable() {
        const results = $('#programEditorTestResults');
        if (!lastTrace?.rows?.length) { results.hidden = true; return; }
        results.hidden = false;
        const hiddenMemory = (lastGoodDescription?.memory ?? []).filter((memory) => memory.type === 'random').map((memory) => memory.name);
        const table = traceTable(lastTrace, { hiddenMemory });
        const element = $('#programEditorTestTable');
        const head = document.createElement('tr');
        head.append(...table.columns.map((column) => Object.assign(document.createElement('th'), { textContent: column.label, className: column.kind })));
        element.replaceChildren(Object.assign(document.createElement('thead'), {}), document.createElement('tbody'));
        element.tHead.append(head);
        element.tBodies[0].append(...table.rows.map((row) => {
            const line = document.createElement('tr');
            line.append(...row.map((value, index) => Object.assign(document.createElement('td'), { textContent: formatCell(value), title: exactTitle(value, formatCell(value)), className: table.columns[index].kind })));
            return line;
        }));
        element.dataset.text = tableText(table);
        const select = $('#programEditorTestPlotColumn');
        const plottable = table.columns.filter((column) => column.kind === 'output' || column.kind === 'memory');
        const chosen = plottable.some((column) => column.key === select.value) ? select.value : plottable[0]?.key ?? '';
        select.replaceChildren(...plottable.map((column) => new Option(column.label, column.key)));
        select.value = chosen;
        const index = table.columns.findIndex((column) => column.key === chosen);
        $('#programEditorTestPlot path').setAttribute('d', index >= 0 ? plotPath(table.rows.map((row) => row[index])) : '');
    }
    $('#programEditorTestPlotColumn').addEventListener('change', () => renderTestTable());
    // The Digits shown setting changed, here or in another window: the ports and the test table written again with its digits.
    onDigitsShownChange(() => { renderPorts(); renderTestTable(); });
    // Copying the table, by the button or from the table itself, copies every digit.
    $('#programEditorTestCopy').addEventListener('click', async () => {
        const text = $('#programEditorTestTable').dataset.text ?? '';
        try { await navigator.clipboard.writeText(text); $('#programEditorTestCopy').textContent = t('codeEditor.copied'); } catch { $('#programEditorTestCopy').textContent = t('codeEditor.copyFailed'); }
        setTimeout(() => { $('#programEditorTestCopy').textContent = t('common.copy'); }, 1500);
    });
    $('#programEditorTestTable').addEventListener('copy', (event) => {
        event.clipboardData?.setData('text/plain', $('#programEditorTestTable').dataset.text ?? '');
        event.preventDefault();
    });

    // An objective's Test: its value on one trial, the numbers it reports, or the error with its line.
    async function runObjectiveTest() {
        if (!view || !host.testObjective) return;
        if (sideFolded) { sideFolded = false; write('konjugate.providerEditor.sideFolded', '0'); }
        showSide(true);
        showSideTab('test');
        const source = view.state.doc.toString();
        const summary = $('#programEditorObjectiveSummary');
        const buttons = [$('#programEditorTest'), $('#programEditorRunObjective')];
        buttons.forEach((button) => { button.disabled = true; });
        summary.className = 'testSummary';
        summary.textContent = t(kind === 'cpp' ? 'codeEditor.compilingTrial' : 'codeEditor.runningTrial');
        $('#programEditorObjectiveProblems').replaceChildren();
        $('#programEditorObjectiveReports').hidden = true;
        let answer;
        try { answer = await host.testObjective(source, target); } catch (error) { answer = { available: false, reason: `${t('codeEditor.testCouldNotRun')} ${localizedMessage(error)}` }; }
        finally { buttons.forEach((button) => { button.disabled = false; }); }
        if (!answer?.available) {
            summary.className = 'testSummary failed';
            summary.textContent = answer?.reason ?? t('codeEditor.objectiveUntestable');
            return;
        }
        if (!answer.ok) {
            summary.className = 'testSummary failed';
            summary.textContent = t('codeEditor.objectiveFailed');
            const item = document.createElement('li');
            item.append(document.createTextNode(`✗ ${answer.message || t('codeEditor.noNumber')}`));
            if (answer.line) {
                const link = Object.assign(document.createElement('button'), { type: 'button', className: 'linkButton testLineLink', textContent: `${t('codeEditor.lineLower', { line: String(answer.line) })} ›` });
                link.dataset.line = String(answer.line);
                item.append(document.createTextNode(' '), link);
            }
            $('#programEditorObjectiveProblems').replaceChildren(item);
            testResult = { source, ok: false, problems: [{ line: answer.line ?? null, message: answer.message ?? '' }] };
            testDiagnostics = answer.line ? [{ line: answer.line, message: answer.message ?? '' }] : [];
            relint();
            return;
        }
        summary.className = 'testSummary passed';
        summary.textContent = t('codeEditor.objectiveValue', { value: formatCell(answer.value) });
        const reports = answer.reports ?? [];
        const table = $('#programEditorObjectiveReports');
        table.hidden = !reports.length;
        table.replaceChildren(...reports.map((report) => {
            const row = document.createElement('tr');
            row.append(Object.assign(document.createElement('th'), { textContent: report.key }), Object.assign(document.createElement('td'), { textContent: formatCell(report.value) }));
            return row;
        }));
        testResult = { source, ok: true, problems: [] };
        testDiagnostics = [];
        relint();
    }
    $('#programEditorRunObjective').addEventListener('click', () => runObjectiveTest());
    $('#programEditorObjectiveProblems').addEventListener('click', (event) => {
        const link = event.target.closest('[data-line]');
        if (link) goToLine(Number(link.dataset.line));
    });

    async function runTest(steps) {
        if (context.objective) { runObjectiveTest(); return; }
        if (!view || !host.test) return;
        showSide(true);
        if (sideFolded) { sideFolded = false; write('konjugate.providerEditor.sideFolded', '0'); showSide(sideShown()); }
        showSideTab('test');
        const source = view.state.doc.toString();
        const inputs = Object.fromEntries(testInputs(declaredForTest(), context.checkInputs ?? {})
            .map((row) => [row.key, row.key in testValues ? testValues[row.key] : row.value]));
        const clocked = Boolean(clockOf());
        const typed = Number($('#programEditorStepSize').value);
        const stepSize = stepSizeTouched || !clocked ? (Number.isFinite(typed) && typed > 0 ? typed : defaultStepSize()) : 0;
        const buttons = [$('#programEditorTest'), $('#programEditorRunOnce'), $('#programEditorStep')];
        buttons.forEach((button) => { button.disabled = true; });
        $('#programEditorTestSummary').textContent = steps ? t('codeEditor.stepping', { count: steps }) : t('codeEditor.runningOnce');
        $('#programEditorTestSummary').className = 'testSummary';
        $('#programEditorTestChecks').replaceChildren();
        $('#programEditorTestProblems').replaceChildren();
        $('#programEditorTestHints').replaceChildren();
        hintSequence += 1;
        let answer;
        try {
            answer = await host.test(source, kind, { inputs, time: testTime, steps, stepSize });
        } catch (error) {
            answer = { available: false, reason: `${t('codeEditor.testCouldNotRun')} ${localizedMessage(error)}` };
        } finally {
            buttons.forEach((button) => { button.disabled = false; });
        }
        if (!answer?.available) {
            $('#programEditorTestSummary').textContent = answer?.reason ?? t('codeEditor.untestable');
            $('#programEditorTestSummary').className = 'testSummary failed';
            return;
        }
        const summary = testSummary(answer);
        const name = answer.program || t('codeEditor.theProgram');
        $('#programEditorTestSummary').textContent = summary.passed ? t('codeEditor.passed', { name }) : `${name}: ${problemCountText(summary.problems.length || 1)}.`;
        $('#programEditorTestSummary').className = `testSummary ${summary.passed ? 'passed' : 'failed'}`;
        $('#programEditorTestChecks').replaceChildren(...summary.checks.map((check) => Object.assign(document.createElement('li'), {
            className: check.passed ? 'passed' : 'failed', textContent: `${check.passed ? '✓' : '✗'} ${check.label}`
        })));
        $('#programEditorTestProblems').replaceChildren(...summary.problems.map((problem) => {
            const item = document.createElement('li');
            const where = problem.step !== null ? ` ${t('codeEditor.atStep', { step: String(problem.step) })}` : '';
            item.append(document.createTextNode(`✗ ${problem.message}${where}`));
            if (problem.line) {
                const link = Object.assign(document.createElement('button'), { type: 'button', className: 'linkButton testLineLink', textContent: `${t('codeEditor.lineLower', { line: String(problem.line) })} ›` });
                link.dataset.line = String(problem.line);
                item.append(document.createTextNode(' '), link);
            }
            return item;
        }));
        lastTrace = answer.trace ?? null;
        renderTestTable();
        if (companion) compareWithCompanion(answer, { inputs, time: testTime, steps, stepSize });
        testResult = { source, ok: summary.passed, problems: summary.problems.length ? summary.problems.map(({ line, message }) => ({ line, message })) : (summary.passed ? [] : [{ line: null, message: t('codeEditor.testFoundProblem') }]) };
        // The same problems, underlined in the code.
        testDiagnostics = summary.problems.filter((problem) => problem.line);
        relint();
        reportStatus();
        // The inputs the engine says the program declares (whatever the panel had read of it), at the values Test ran them.
        const declared = Object.fromEntries((answer.inputs ?? []).map((port) => [port.key, port.key in inputs ? inputs[port.key] : Number(port.default) || 0]));
        if (summary.passed && lastTrace?.rows?.length) findStillInputs({ source, inputs: Object.keys(declared).length ? declared : inputs, time: testTime, steps: Math.min(steps, 20), stepSize, trace: lastTrace });
    }

    // After Test passes: each input changed a little, the same steps run again; one whose change moves no output over them is said, as a
    // hint and never an error (it may be read only in some cases). One run per input, after the rest, and dropped if Test runs again.
    let hintSequence = 0;
    async function findStillInputs({ source, inputs, time, steps, stepSize, trace }) {
        const sequence = ++hintSequence;
        const hints = $('#programEditorTestHints');
        const keys = Object.keys(inputs).slice(0, 12);
        if (!keys.length) { hints.replaceChildren(); return; }
        hints.replaceChildren(Object.assign(document.createElement('li'), { className: 'pending', textContent: t('codeEditor.checkingInputs') }));
        const baseline = trace.rows.slice(0, steps + 1);
        const still = [];
        for (const key of keys) {
            let answer;
            try { answer = await host.test(source, kind, { inputs: { ...inputs, [key]: nudgedValue(inputs[key]) }, time, steps, stepSize }); } catch { answer = null; }
            if (sequence !== hintSequence || source !== session.source) return;
            if (answer?.available && answer.ok && outputsUnmoved(baseline, answer.trace?.rows)) still.push(key);
        }
        hints.replaceChildren(...still.map((key) => Object.assign(document.createElement('li'), {
            textContent: t('codeEditor.stillInput', { key })
        })));
    }
    $('#programEditorTestProblems').addEventListener('click', (event) => {
        const link = event.target.closest('[data-line]');
        if (link) goToLine(Number(link.dataset.line));
    });
    $('#programEditorTest').addEventListener('click', () => runTest(0));
    $('#programEditorRunOnce').addEventListener('click', () => runTest(0));
    $('#programEditorStep').addEventListener('click', () => {
        const steps = Math.round(Number($('#programEditorSteps').value));
        runTest(Number.isFinite(steps) && steps >= 1 ? Math.min(steps, 10000) : 10);
    });

    // ---- Writing aids: completion, hover and snippets (docs/proposals/codeEditor.md, "Writing aids") -------------------------------------
    // What the code declares now (its ports and memory by the names it uses), and what the model binds each port to.
    function declaredNow(source) {
        const ports = sourcePorts(kind, source);
        return { inputs: ports.inputs, outputs: ports.outputs, memory: sourceMemory(kind, source) };
    }
    function bindingsByKey() {
        return Object.fromEntries((portContext.bindings ?? []).map((binding) => [binding.key, { label: binding.label, value: binding.value }]));
    }
    function programCompletionSource(completion) {
        if (!context.program) return null;
        const line = completion.state.doc.lineAt(completion.pos);
        const before = line.text.slice(0, completion.pos - line.from);
        const answer = programCompletions({ kind, before, declared: declaredNow(completion.state.doc.toString()), bindings: bindingsByKey(), explicit: completion.explicit });
        if (!answer) return null;
        return {
            from: line.from + answer.from,
            // The program's own ports in the order it declares them (a boost each, or CodeMirror sorts them by name); snippets last.
            options: answer.options.map((option, index) => (option.snippet
                ? snippetCompletion(option.snippet, { label: option.label, detail: option.detail, type: 'text', boost: -50 })
                : { label: option.label, type: option.type, detail: option.detail, info: option.info,
                    boost: option.type === 'property' || option.type === 'variable' ? Math.max(-49, 49 - index) : 0 })),
            validFor: /^\w*$/
        };
    }
    const programHoverTooltip = hoverTooltip((hoverView, position) => {
        if (!context.program) return null;
        const line = hoverView.state.doc.lineAt(position);
        const offset = position - line.from;
        let start = offset;
        let end = offset;
        while (start > 0 && /\w/.test(line.text[start - 1])) start -= 1;
        while (end < line.text.length && /\w/.test(line.text[end])) end += 1;
        if (start === end) return null;
        const hover = programHover({ kind, name: line.text.slice(start, end), before: line.text.slice(0, start),
            declared: declaredNow(hoverView.state.doc.toString()), bindings: bindingsByKey() });
        if (!hover) return null;
        return {
            pos: line.from + start, end: line.from + end, above: true,
            create() {
                const dom = document.createElement('div');
                dom.className = 'programHover';
                dom.append(Object.assign(document.createElement('strong'), { textContent: hover.title }),
                    Object.assign(document.createElement('p'), { textContent: hover.text }));
                if (hover.link) {
                    const link = Object.assign(document.createElement('a'), { href: hover.link, textContent: hover.linkText, className: 'programHoverLink' });
                    link.addEventListener('click', (event) => {
                        event.preventDefault();
                        host.openExternal?.(hover.link);
                    });
                    dom.append(link);
                }
                return { dom };
            }
        };
    }, { hoverTime: 350 });

    // ---- Opening -------------------------------------------------------------------------------------------------------------------
    function createView(source) {
        view?.destroy();
        const state = EditorState.create({
            doc: source,
            extensions: [
                basicSetup,
                kind === 'python' ? python() : cpp(),
                (kind === 'python' ? pythonLanguage : cppLanguage).data.of({ autocomplete: programCompletionSource }),
                programHoverTooltip,
                themeCompartment.of(buildThemeExtensions(activeTheme())),
                lintGutter(),
                // C++ waits longer for a pause than Python: its check starts a compiler.
                linter(sourceLinter, { delay: kind === 'cpp' ? 800 : 500, needsRefresh: asksToRelint }),
                EditorView.updateListener.of((update) => {
                    if (!update.docChanged) return;
                    session.edit(update.state.doc.toString());
                    refreshApplyState();
                    refreshFormat();
                    scheduleDescribe();
                })
            ]
        });
        view = new EditorView({ state, parent: $('#programEditorHost') });
        editor.view = view;
    }

    function load(payload) {
        companion = payload.companion?.kind === 'python' && typeof payload.companion.source === 'string' ? { ...payload.companion } : null;
        $('#programEditorCompanion').hidden = !companion;
        $('#programEditorCompanionSource').textContent = companion?.source ?? '';
        $('#programEditorCompare').hidden = true;
        $('#programEditorAskAssistant').hidden = !(companion && host.askAssistant);
        $('#programEditorFromAssistant').hidden = true;
        $('#programEditorReplaced').hidden = !(payload.previousKind === 'python' && host.restorePrevious);
        kind = payload.kind === 'python' ? 'python' : 'cpp';
        title = payload.title ?? '';
        target = payload.target ?? null;
        context = { program: Boolean(payload.program), checkInputs: payload.checkInputs ?? {}, modelStep: Number(payload.modelStep) > 0 ? Number(payload.modelStep) : null,
            objective: payload.purpose === 'objective', objectivePorts: Array.isArray(payload.objectivePorts) ? payload.objectivePorts : [] };
        portContext = { bindings: payload.ports?.bindings ?? [], outputs: payload.ports?.outputs ?? [], candidates: payload.ports?.candidates };
        pickerPort = null;
        bindingNote = '';
        if (payload.showPorts && sideFolded) { sideFolded = false; write('konjugate.providerEditor.sideFolded', '0'); }
        description = null;
        lastGoodDescription = null;
        portsStale = false;
        portsNote = '';
        selectedPort = payload.port ?? null;
        revealPortOnDescription = Boolean(payload.port) && !payload.line;
        showSide(sideShown());
        session.load(payload.source ?? '');
        programKind = payload.programKind === 'node' ? 'node' : 'relationship';
        blankTemplates = Array.isArray(payload.blankTemplates) ? payload.blankTemplates
            : payload.templateSource ? [{ id: 'blank', label: t('codeEditor.blank'), description: t('codeEditor.fromBindings'), source: payload.templateSource }] : [];
        $('#programEditorTemplates').hidden = !context.program && !blankTemplates.length;
        showTemplateMenu(false);
        lintResult = { source: null, problems: [] };
        testResult = { source: null, ok: false, problems: [] };
        testValues = {};
        testTime = 0;
        stepSizeTouched = false;
        lastTrace = null;
        testDiagnostics = [];
        $('#programEditorTestResults').hidden = true;
        $('#programEditorObjectiveSummary').textContent = '';
        $('#programEditorObjectiveProblems').replaceChildren();
        $('#programEditorObjectiveReports').hidden = true;
        $('#programEditorTestSummary').textContent = '';
        $('#programEditorTestChecks').replaceChildren();
        $('#programEditorTestProblems').replaceChildren();
        diagnostics = [];
        showProblemCount(t('codeEditor.checking'), 'unknown');
        host.setTitle(programEditorTitle(title));
        createView(session.source);
        refreshApplyState();
        $('#programEditorConvertPanel').hidden = true;
        pendingReplacement = null;
        refreshFormat();
        applyActiveTheme();
        // Write program: a new program starts from its template, unsaved until applied (undo leaves it empty again).
        if (payload.startWith && !session.source.trim()) view.dispatch({ changes: { from: 0, insert: payload.startWith } });
        // Write program: an empty program opens with the choices showing, so the first click gives a working program.
        if (payload.showTemplates && !session.source.trim()) showTemplateMenu(true);
        if (payload.convert && context.program && programSourceVersion(kind, session.source) === 1) showConversion();
        renderPorts();
        scheduleDescribe(0);
        if (companion && !session.source.trim()) writeCppVersion();
    }

    // Write it in C++: the C++ version of the companion Python program, from the engine's reading of it, as a new program not yet applied
    // (as Write program starts one), so Use the C++ program is ready once it is written.
    async function writeCppVersion() {
        const python = companion;
        let description;
        try { description = host.describe ? await host.describe(python.source, 'python', context.checkInputs ?? {}) : null; } catch (error) { description = { available: false, reason: localizedMessage(error) }; }
        if (companion !== python || !view || view.state.doc.length) return;
        if (!description?.available || !description.ok) {
            const reason = description?.reason ?? (description?.problems ?? []).map((problem) => problem.message).join(' ') ?? '';
            showProblemCount(t('codeEditor.writeInCpp.cannotRead', { reason }), 'invalid');
            return;
        }
        view.dispatch({ changes: { from: 0, insert: cppVersionOfPython(description, python.source, { title }) } });
    }

    // Test, written beside a Python program: the Python program run on the same inputs, and whether every output agrees.
    async function compareWithCompanion(cppAnswer, request) {
        const line = $('#programEditorCompare');
        line.hidden = false;
        line.className = 'testSummary';
        line.textContent = t('codeEditor.writeInCpp.comparing');
        let pythonAnswer;
        try { pythonAnswer = await host.test(companion.source, 'python', request); } catch (error) { pythonAnswer = { available: false, reason: localizedMessage(error) }; }
        if (!pythonAnswer?.available || !pythonAnswer.trace) {
            line.className = 'testSummary failed';
            line.textContent = t('codeEditor.writeInCpp.pythonFailed', { reason: pythonAnswer?.reason ?? (pythonAnswer?.problems ?? []).join(' ') });
            return;
        }
        const compared = compareOutputs(cppAnswer.trace, pythonAnswer.trace);
        const count = compared.steps;
        if (compared.agreement === 'identical') {
            line.className = 'testSummary passed';
            line.textContent = t('codeEditor.writeInCpp.identical', { count });
        } else if (compared.agreement === 'close') {
            line.className = 'testSummary passed';
            line.textContent = t('codeEditor.writeInCpp.close', { count, difference: compared.largest.toPrecision(2) }); // number-display: a difference, written to two figures
        } else {
            const first = compared.first ?? {};
            line.className = 'testSummary failed';
            line.textContent = t('codeEditor.writeInCpp.differs', { output: first.key ?? '', step: String(first.step ?? 0), time: formatCell(first.time ?? 0), cpp: String(first.cpp), python: String(first.python) });
        }
    }
    $('#programEditorRestorePrevious').addEventListener('click', () => host.restorePrevious?.(target));
    $('#programEditorAskAssistant').addEventListener('click', () => { if (view) host.askAssistant?.(target, view.state.doc.toString()); });

    // The assistant's C++ program (Write it in C++, setProgram), for the program open here: in the draft, replacing it as one change (undo
    // brings the draft back), not applied; Test compares it. Answers whether it was taken.
    function setDraft(forTarget, source) {
        if (!view || !companion || !sameTarget(forTarget, target) || typeof source !== 'string') return false;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: source } });
        $('#programEditorFromAssistant').hidden = false;
        view.focus();
        return true;
    }

    function revealLineOrPort(payload) {
        const line = payload.line ?? portDeclarationLine(session.source, payload.port);
        if (payload.port) {
            selectedPort = payload.port;
            // A port the source does not name as written (Python's level_rate is the key levelRate) waits for the engine's line.
            revealPortOnDescription = !line;
            renderPorts();
        }
        if (line) goToLine(line, payload.column ?? 1);
        else view?.focus();
    }

    // A program to edit. The same program open with unsaved changes is only brought forward (at the asked line); another program asks
    // first whether to apply the changes to the one open. Answers whether the new program was loaded.
    async function open(payload = {}) {
        if (view && session.dirty) {
            if (sameTarget(payload.target ?? null, target) && payload.kind === kind) {
                revealLineOrPort(payload);
                return false;
            }
            if (!await mayLeave()) return false;
        }
        load(payload);
        revealLineOrPort(payload);
        return true;
    }

    const editor = {
        view: null,
        open,
        setDraft,
        requestClose,
        apply,
        goToLine,
        get dirty() { return session.dirty; },
        get marks() { return shownMarks.map((mark) => ({ ...mark })); },
        get title() { return title; },
        get target() { return target; }
    };
    return editor;
}
