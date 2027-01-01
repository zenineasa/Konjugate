/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// src/i18n.mjs: the message formatter, lookup and fallback, errors in the person's language, choosing a language from
// the system's, and reading the numbers people type (docs/proposals/i18n.md).

import assert from 'node:assert/strict';
import test from 'node:test';
import {
    LocalizedError, currentLanguage, englishText, errorForWindow, formatDate, formatDateTime, formatList, formatMessage, formatNumber, formatTime, languageEntry,
    languages, loadCatalog, localizedMessage, matchLanguage, messageIn, messageArguments, messagePart, parseMessage, parseNumberInput, setLanguage, t
} from '../src/i18n.mjs';
import { numberFieldText } from '../src/renderer/numberFields.mjs';

test('arguments, numbers and dates are formatted in the language asked for', () => {
    assert.equal(formatMessage('Hello {name}!', { name: 'Ada' }), 'Hello Ada!');
    assert.equal(formatMessage('{value}', { value: 1234.5 }), '1234.5', 'a plain argument is not grouped or localized');
    assert.equal(formatMessage('{value, number}', { value: 1234.5 }, 'de'), '1.234,5');
    assert.equal(formatMessage('{value, number}', { value: 1234.5 }, 'fr'), '1 234,5');
    assert.equal(formatMessage('{share, number, percent}', { share: 0.25 }), '25%');
    assert.equal(formatMessage('{count, number, integer}', { count: 2.6 }), '3');
    assert.equal(formatMessage('{when, date, long}', { when: Date.UTC(2026, 11, 2, 12) }, 'de'), '2. Dezember 2026');
    assert.equal(formatMessage('Missing {gone}'), 'Missing {gone}', 'an argument not given is left visible');
});

test('plurals follow each language\'s own cases, with =N, an offset and #', () => {
    const states = '{count, plural, =0 {no states} one {# state} other {# states}}';
    assert.deepEqual([0, 1, 2, 1000].map((count) => formatMessage(states, { count })), ['no states', '1 state', '2 states', '1,000 states']);
    const french = '{count, plural, one {# état} many {# d’états} other {# états}}';
    assert.deepEqual([0, 1, 2, 1000000].map((count) => formatMessage(french, { count }, 'fr')), ['0 état', '1 état', '2 états', '1 000 000 d’états']);
    assert.equal(formatMessage('{count, plural, other {# 個}}', { count: 1 }, 'ja'), '1 個');
    assert.equal(formatMessage('{count, plural, offset:1 =0 {nobody} =1 {{name}} one {{name} and # other} other {{name} and # others}}', { count: 3, name: 'Ada' }), 'Ada and 2 others');
    assert.equal(formatMessage('{place, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}', { place: 22 }), '22nd');
    assert.equal(formatMessage('{kind, select, rate {a Rate} update {an Update} other {a state}}', { kind: 'update' }), 'an Update');
    assert.equal(formatMessage('{kind, select, rate {a Rate} other {a state}}', { kind: 'weird' }), 'a state');
});

test('apostrophes quote braces and #, and two are one', () => {
    assert.equal(formatMessage("It's {name}'s", { name: 'Ada' }), "It's Ada's", 'an apostrophe before a letter is itself');
    assert.equal(formatMessage("It''s '{literal}' and '#' outside", {}), "It's {literal} and '#' outside");
    assert.equal(formatMessage("{n, plural, other {'#' is # here}}", { n: 5 }), '# is 5 here');
    assert.equal(formatMessage("'{a ''quoted'' brace}'"), "{a 'quoted' brace}");
});

test('a message outside the subset is refused, naming the place', () => {
    for (const [text, problem] of [
        ['{count, plural, one {x}}', "without an 'other' case"],
        ['{count, plural, single {x} other {y}}', "'single' is not a plural case"],
        ['{value, number, ::currency/EUR}', 'is not a number style'],
        ['{value, spellout}', "'spellout' is not an argument type"],
        ['Unclosed {name', 'An unclosed argument'],
        ['{name, number', "Expected '}'"],
        ['A stray } here', "unmatched '}'"],
        ["'{never closed", 'unclosed quote'],
        ['{9lives}', 'is not an argument name'],
        ['{n, plural, one {a} one {b} other {c}}', "The case 'one' twice"]
    ]) {
        assert.throws(() => parseMessage(text), (error) => error.name === 'MessageSyntaxError' && error.message.includes(problem), text);
    }
});

test('messageArguments lists each argument with its kinds, through plural cases', () => {
    const found = messageArguments(parseMessage('{count, plural, one {# of {total}} other {# of {total, number}}} {name}'));
    assert.deepEqual(Object.fromEntries([...found].map(([name, kinds]) => [name, [...kinds].sort()])), { count: ['plural'], total: ['argument', 'number'], name: ['argument'] });
});

test('t() looks in the chosen language, then English, then gives the key', () => {
    try {
        assert.equal(currentLanguage(), 'en');
        assert.match(t('numberField.notANumber'), /^This is not a number/);
        setLanguage('de', { 'numberField.notANumber': 'Keine Zahl.' });
        assert.equal(currentLanguage(), 'de');
        assert.equal(t('numberField.notANumber'), 'Keine Zahl.');
        assert.match(t('numberField.secondSeparator'), /^This number already has/, 'a key German lacks shows its English');
        assert.equal(t('no.such.key'), 'no.such.key');
        assert.match(englishText('numberField.notANumber'), /^This is not a number/);
        const error = new LocalizedError('numberField.notANumber');
        assert.match(error.message, /^This is not a number/, 'an error\'s own message stays English');
        assert.equal(localizedMessage(error), 'Keine Zahl.');
        assert.equal(localizedMessage(new Error('Plain')), 'Plain');
        assert.equal(formatNumber(1234.5), '1.234,5');
        assert.throws(() => setLanguage('xx'), /no language 'xx'/);
    } finally {
        setLanguage('en');
    }
});

test('an error thrown in the main process reaches a window with its key, and is shown in the window\'s language', () => {
    try {
        setLanguage('de', { 'dialogs.load.couldNotOpen': 'Das Projekt konnte nicht geöffnet werden · {error}' });
        const thrown = new LocalizedError('dialogs.load.couldNotOpen', { error: 'kaputt' });
        thrown.code = 'E_OPEN';
        const sent = errorForWindow(thrown);
        assert.ok(sent.message.startsWith('Could not open the project · kaputt'), 'the English stays first, for logs');
        assert.equal(sent.code, 'E_OPEN');
        // What Electron hands the window: only the message, with its own prefix.
        const arrived = new Error(`Error invoking remote method 'projectOpen': Error: ${sent.message}`);
        assert.equal(localizedMessage(arrived), 'Das Projekt konnte nicht geöffnet werden · kaputt');
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'projectOpen': Error: Plain words`)), 'Plain words', 'any other error loses only the prefix');
        // A key this window does not know: the English, without the tail.
        const unknown = new Error(`Error invoking remote method 'x': Error: English words ⟦i18n {"key":"no.such.key","values":{}}⟧`);
        assert.equal(localizedMessage(unknown), 'English words');
        const plain = new Error('Not localized');
        assert.equal(errorForWindow(plain), plain, 'any other error is passed on as it is');
    } finally {
        setLanguage('en');
    }
});

test('dates and numbers on screen read as toLocaleString() wrote them in English', () => {
    const moment = new Date(2026, 11, 2, 8, 5, 9);
    assert.equal(formatDateTime(moment), moment.toLocaleString('en'));
    assert.equal(formatDate(moment), moment.toLocaleDateString('en'));
    assert.equal(formatTime(moment), moment.toLocaleTimeString('en'));
    assert.equal(formatTime(moment.getTime(), { hour: '2-digit', minute: '2-digit' }), moment.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' }));
    assert.equal(formatNumber(1234567.891), (1234567.891).toLocaleString('en'));
});

test('the language list: English reviewed, German shipped, unreviewed', () => {
    // English first, then German; the languages added after them are not listed here, so adding one changes no test.
    assert.deepEqual(languages.slice(0, 2).map((language) => language.code), ['en', 'de']);
    assert.equal(new Set(languages.map((language) => language.code)).size, languages.length);
    assert.equal(languageEntry('en').reviewed, true);
    assert.deepEqual({ ...languageEntry('de') }, { code: 'de', name: 'Deutsch', englishName: 'German', reviewed: false });
    assert.equal(languageEntry('xx'), null);
});

test('the system\'s languages are matched by language, then script or region', () => {
    const all = ['en', 'de', 'zh-Hans', 'ja', 'es', 'pt-BR', 'fr', 'ko', 'it'];
    for (const [preferred, expected] of [
        [['de-AT'], 'de'], [['de_CH'], 'de'], [['en-GB'], 'en'],
        [['zh-CN'], 'zh-Hans'], [['zh-SG'], 'zh-Hans'], [['zh'], 'zh-Hans'], [['zh-Hans-HK'], 'zh-Hans'],
        [['zh-TW'], null], [['zh-HK'], null], [['zh-Hant'], null],
        [['pt-PT'], 'pt-BR'], [['pt'], 'pt-BR'], [['es-419'], 'es'], [['es-MX'], 'es'], [['fr-CA'], 'fr'],
        [['nl-NL', 'de-DE', 'en-US'], 'de'], [['zh-TW', 'ja-JP'], 'ja'], [['nl', 'sv'], null], [['not a tag!'], null], [[], null]
    ]) {
        assert.equal(matchLanguage(preferred, all), expected, preferred.join(', '));
    }
    assert.equal(matchLanguage(['xx-XX', 'de-DE']), 'de', 'only the languages the app has, German among them');
});

test('a typed number takes a dot or a comma, never a grouping separator', () => {
    for (const [typed, expected] of [
        ['1.5', 1.5], ['1,5', 1.5], [' -2,25 ', -2.25], ['+3', 3], ['.5', 0.5], [',5', 0.5], ['7.', 7], ['1e-3', 0.001], ['2,5E3', 2500],
        ['1.000,5', NaN], ['1,000.5', NaN], ['1,000,000', NaN], ['1 000', NaN], ['', NaN], ['abc', NaN], ['1.2.3', NaN], ['--1', NaN]
    ]) {
        assert.ok(Object.is(parseNumberInput(typed), expected), `${JSON.stringify(typed)} gave ${parseNumberInput(typed)}`);
    }
});

test('a number pasted into a field keeps its dot or has its comma made one; anything else is refused', () => {
    assert.equal(numberFieldText('1,5'), '1.5');
    assert.equal(numberFieldText(' 2.75 '), '2.75');
    assert.equal(numberFieldText('-0,001'), '-0.001');
    assert.equal(numberFieldText('1.000,5'), null);
    assert.equal(numberFieldText('1,000,000'), null);
});

test('a message part is said in the language of the message it is part of, and travels with an error to a window', () => {
    const error = new LocalizedError('codeExport.programSeveralOutputs', { entity: messagePart('codeExport.entity.relationship', { name: 'Heat loss' }) });
    assert.equal(error.message, 'The program of the relationship "Heat loss" has several outputs, which code export cannot write yet -- export blocked.', 'its own message is all English');
    try {
        setLanguage('de', { 'codeExport.programSeveralOutputs': '{entity}: Das Programm hat mehrere Ausgänge.', 'codeExport.entity.relationship': 'Beziehung „{name}“' });
        assert.equal(localizedMessage(error), 'Beziehung „Heat loss“: Das Programm hat mehrere Ausgänge.');
        const arrived = new Error(`Error invoking remote method 'export': Error: ${errorForWindow(error).message}`);
        assert.equal(localizedMessage(arrived), 'Beziehung „Heat loss“: Das Programm hat mehrere Ausgänge.');
    } finally {
        setLanguage('en');
    }
});

test('a CSV file\'s rows, the twin\'s timing and merging FMUs say what is wrong in the person\'s language', async () => {
    const { parseCsv } = await import('../src/csvImport.mjs');
    const { timingProblem } = await import('../src/twinSetup.mjs');
    const { mergeFmuPackages } = await import('../src/fmiExport.mjs');
    const { messages: german } = await loadCatalog('de');
    let unreadable;
    try { parseCsv('time,x\n0,1\n1,oops'); } catch (error) { unreadable = error; }
    assert.equal(unreadable.key, 'csvImport.notNumber');
    assert.match(unreadable.message, /^Row \d+, column 2 \("oops"\) is not a valid number\.$/);
    let tooFew;
    try { mergeFmuPackages([{ name: 'a.fmu', data: new Uint8Array() }]); } catch (error) { tooFew = error; }
    assert.equal(tooFew.message, 'Merging an FMU needs at least two files.');
    assert.equal(timingProblem({ window: 0.75, stride: 0.5, horizon: 1, timeStep: 0.5 }), 'The window (0.75 s) must be a whole number of time steps (0.5 s each).');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(unreadable), `Zeile ${unreadable.values.row}, Spalte 2 („oops“) ist keine gültige Zahl.`);
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'mergeFmus': Error: ${errorForWindow(tooFew).message}`)), 'Zum Zusammenführen einer FMU braucht es mindestens zwei Dateien.');
        assert.equal(timingProblem({ window: 0.75, stride: 0.5, horizon: 1, timeStep: 0.5 }), 'Das Fenster (0,75 s) muss eine ganze Zahl von Zeitschritten sein (je 0,5 s).');
        assert.equal(timingProblem({ window: 600, stride: 900, horizon: 600, timeStep: 1 }), 'Der Zwilling macht mindestens einen Schritt pro Fenster: Bei einem Fenster von 10 min machen Sie alle 10 min oder öfter einen Schritt (jetzt alle 15 min).');
    } finally {
        setLanguage('en');
    }
});

test('why an FMU\'s binaries cannot run here is said in the person\'s language, the binaries refused within it', async () => {
    const { chooseFmuBinary, describeChosenBinary } = await import('../src/fmiBinary.mjs');
    const { FmiResolutionError } = await import('../src/fmuRefusals.mjs');
    const { messages: german } = await loadCatalog('de');
    // An Intel-only Mach-O binary, and a universal one for Intel's two processors: neither runs on Apple Silicon.
    const machO = (cpu) => {
        const bytes = new Uint8Array(8);
        new DataView(bytes.buffer).setUint32(0, 0xcffaedfe, false);
        new DataView(bytes.buffer).setUint32(4, cpu, true);
        return bytes;
    };
    const universal = (...cpus) => {
        const bytes = new Uint8Array(8 + cpus.length * 20);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, 0xcafebabe, false);
        view.setUint32(4, cpus.length, false);
        cpus.forEach((cpu, index) => view.setUint32(8 + index * 20, cpu, false));
        return bytes;
    };
    const files = { 'binaries/darwin64/M.dylib': universal(0x01000007, 7), 'binaries/aarch64-darwin/M.dylib': machO(0x01000007) };
    const choose = () => chooseFmuBinary({ fmiVersion: '2.0', modelIdentifier: 'M' }, async (path) => files[path] ?? null, { platform: 'darwin', arch: 'arm64' });
    const none = await choose();
    assert.equal(describeChosenBinary(none, '2.0'),
        'This computer cannot run it: it has no binary this computer (aarch64-darwin) can run (binaries/darwin64/M.dylib is built for x86_64 and x86; binaries/aarch64-darwin/M.dylib is built for x86_64).');
    const error = new FmiResolutionError('fmiResolver.platformMissing', { name: 'M', guid: 'g', problem: none.problem }, 'FMU_PLATFORM_MISSING');
    assert.equal(error.code, 'FMU_PLATFORM_MISSING');
    assert.match(error.message, /^FMU M \(g\) cannot run here: it has no binary this computer \(aarch64-darwin\) can run \(.*\)\. Export or merge/);
    try {
        setLanguage('de', german);
        assert.equal(describeChosenBinary(await choose(), '2.0'),
            'Dieser Computer kann sie nicht ausführen: sie hat keine Binärdatei, die dieser Computer (aarch64-darwin) ausführen kann (binaries/darwin64/M.dylib ist für x86_64 und x86 gebaut; binaries/aarch64-darwin/M.dylib ist für x86_64 gebaut).');
        // Thrown in English in the main process, it is said in German in the window, the binaries refused with it.
        const arrived = new Error(`Error invoking remote method 'validate': Error: ${errorForWindow(error).message}`);
        assert.match(localizedMessage(arrived), /^Die FMU M \(g\) kann hier nicht laufen: sie hat keine Binärdatei, .* \(binaries\/darwin64\/M\.dylib ist für x86_64 und x86 gebaut; .*\)\. Exportieren Sie/);
    } finally {
        setLanguage('en');
    }
});

test('why an FMU file cannot be added is said in the person\'s language, with what it wraps', async () => {
    const { strToU8, zipSync } = await import('fflate');
    const { FmuPackageError, inspectFmuArchive } = await import('../src/fmuPackage.mjs');
    const { messages: german } = await loadCatalog('de');
    // An FMU offering neither interface (one offering only Model Exchange is run integrated by Konjugate, docs/proposals/modelExchange.md).
    const neither = zipSync({ 'modelDescription.xml': strToU8('<fmiModelDescription fmiVersion="2.0" guid="g" modelName="M"></fmiModelDescription>') });
    let refused;
    try { inspectFmuArchive(neither); } catch (error) { refused = error; }
    assert.equal(refused.key, 'fmiModelDescription.noCoSimulation');
    assert.match(refused.message, /^This FMU declares neither Co-Simulation nor Model Exchange/);
    const wrapped = new FmuPackageError('fmuPackage.installFailed', { reason: messagePart('fmuPackage.alreadyInstalled') }, 'INSTALL_FAILED');
    assert.equal(wrapped.code, 'INSTALL_FAILED');
    assert.equal(wrapped.message, 'The FMU could not be installed: That FMU version is already installed.');
    try {
        setLanguage('de', german);
        assert.match(localizedMessage(new Error(`Error invoking remote method 'fmuAdd': Error: ${errorForWindow(refused).message}`)), /^Diese FMU gibt weder Co-Simulation noch Model Exchange an/);
        assert.equal(localizedMessage(errorForWindow(wrapped).message), 'Die FMU konnte nicht installiert werden: Diese Version der FMU ist bereits installiert.');
    } finally {
        setLanguage('en');
    }
});

test('why a twin cannot replay, refit or take a change is said in the person\'s language, each part of a list with it', async () => {
    const { ReplayError, replayPlan } = await import('../src/dataLogReplay.mjs');
    const { messages: german } = await loadCatalog('de');
    const listed = messagePart('twin.replay.list', { first: messagePart('twin.replay.lostOutput', { signal: 'T' }), last: messagePart('twin.replay.lostInput', { signal: 'heater' }) });
    const refused = new ReplayError('twin.replay.mappingLost', { lost: listed });
    assert.equal(refused.message, 'The change was not applied: T is compared with a state the change removes; heater drives a shared parameter the change removes. Fix the mapping in the setup first.');
    let unmapped;
    try { replayPlan({ nodes: [], edges: [] }, { observations: [] }, [], { timeStep: 1 }); } catch (error) { unmapped = error; }
    assert.ok(unmapped instanceof ReplayError);
    assert.equal(unmapped.message, 'Map at least one measured signal to a state, so there is something to compare.');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'twinApplyModel': Error: ${errorForWindow(refused).message}`)),
            'Die Änderung wurde nicht angewandt: T wird mit einem Zustand verglichen, den die Änderung entfernt; heater treibt einen gemeinsamen Parameter an, den die Änderung entfernt. Korrigieren Sie zuerst die Zuordnung in der Einrichtung.');
        assert.equal(localizedMessage(unmapped), 'Ordnen Sie mindestens ein gemessenes Signal einem Zustand zu, damit es etwas zu vergleichen gibt.');
        assert.equal(t('twin.room.event.membersNotRerun', { reason: t('twin.reason.noReadingSinceMove') }), 'Die Mitglieder des Schätzers werden über die Vergangenheit nicht neu gerechnet (kein Messwert seit dem letzten Schritt).');
    } finally {
        setLanguage('en');
    }
});

test('why a port cannot be declared or its test signal is not used is said in the person\'s language', async () => {
    const { declareRootPort, rootPortSignalUsable } = await import('../src/components.mjs');
    const { messages: german } = await loadCatalog('de');
    let refused;
    try { declareRootPort({ nodes: [], edges: [] }, { stateId: 7 }); } catch (error) { refused = error; }
    assert.equal(refused.message, 'A port must be a state of the project.');
    const ratePort = { symbol: 'T', direction: 'in', kind: 'rate', signal: { kind: 'constant', value: 1 } };
    assert.equal(rootPortSignalUsable(ratePort), 'T is a Rate: a signal sets a value, so it is for an in port on an Update.');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(refused), 'Ein Anschluss muss ein Zustand des Projekts sein.');
        assert.equal(rootPortSignalUsable(ratePort), 'T ist eine Änderungsrate: Ein Signal setzt einen Wert, also ist es für einen Eingang auf einer Aktualisierung.');
    } finally {
        setLanguage('en');
    }
});

test('why a package cannot be installed, and the web edition\'s review of it, are said in the person\'s language', async () => {
    const { PackageArchiveError, validatePackageManifest } = await import('../src/packageInspection.mjs');
    const { messages: german } = await loadCatalog('de');
    let refused;
    try { validatePackageManifest({ format: 'other' }); } catch (error) { refused = error; }
    assert.ok(refused instanceof PackageArchiveError);
    assert.equal(refused.code, 'INVALID_MANIFEST');
    assert.equal(refused.message, 'The package manifest format is unsupported.');
    assert.equal(t('packages.review.adds.providers', { count: 2, n: '2' }), 'Adds 2 relationship providers written in Python, for models to use');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(refused), 'Das Format des Paketmanifests wird nicht unterstützt.');
        assert.equal(t('packages.review.adds.providers', { count: 1, n: '1' }), 'Fügt 1 in Python geschriebenen Beziehungs-Provider hinzu, den Modelle verwenden können');
        assert.equal(t('packages.review.title', { name: 'Tanks', version: '1.2.0' }), 'Tanks 1.2.0 installieren?');
    } finally {
        setLanguage('en');
    }
});

test('why a template or a library section cannot be used is said in the person\'s language, with who it is about', async () => {
    const { fragmentTemplateProblems, validateComponentTemplate } = await import('../src/componentTemplate.mjs');
    const { sectionPathProblem } = await import('../src/librarySections.mjs');
    const { messages: german } = await loadCatalog('de');
    const fragment = { nodes: [{ id: 1, name: 'Tank', states: [], implementation: { kind: 'fmu' } }], edges: [], sharedParameters: [] };
    let refused;
    try { validateComponentTemplate({ kind: 'bundle', id: 'pair', name: 'Pair', domains: ['custom'], endpoints: [{ id: 'a', label: 'A' }] }); } catch (error) { refused = error; }
    assert.deepEqual(fragmentTemplateProblems(fragment), ['Node "Tank" has a program that is not inline cpp or python source.']);
    assert.equal(refused.message, 'A bundle needs at least two endpoints.');
    assert.equal(sectionPathProblem(['Pumps/Valves']), 'A section name cannot contain "/".');
    try {
        setLanguage('de', german);
        assert.deepEqual(fragmentTemplateProblems(fragment), ['Der Knoten „Tank“ hat ein Programm, das kein eingebetteter cpp- oder python-Quelltext ist.']);
        assert.equal(localizedMessage(refused), 'Ein Bündel braucht mindestens zwei Endpunkte.');
        assert.equal(sectionPathProblem(['Pumps/Valves']), 'Ein Abschnittsname darf kein „/“ enthalten.');
    } finally {
        setLanguage('en');
    }
});

test('the web edition\'s offline button, its errors and a list joined with "or" are said in the person\'s language', async () => {
    const { offlineButtonState } = await import('../src/renderer/webShims/offline.mjs');
    const { messages: german } = await loadCatalog('de');
    const refused = new LocalizedError('webEdition.fmuDesktopOnly');
    assert.equal(offlineButtonState({ state: 'saving', done: 5, total: 20 }).label, 'Saving for offline use… 25%');
    assert.equal(t('cards.parameters.summary', { count: 3, shared: 1 }), '3 parameters · 1 shared');
    assert.equal(t('cards.parameters.summary', { count: 1, shared: 0 }), '1 parameter');
    try {
        setLanguage('de', german);
        assert.equal(offlineButtonState({ state: 'saving', done: 5, total: 20 }).label, 'Wird für die Offline-Nutzung gespeichert … 25 %');
        assert.equal(localizedMessage(refused), 'FMUs laufen nur in der Desktop-App.');
        assert.equal(t('settings.assistant.pasteKeyFrom', { providers: formatList(['OpenAI', 'Gemini'], 'disjunction') }), 'Fügen Sie einen Schlüssel von OpenAI oder Gemini ein.');
    } finally {
        setLanguage('en');
    }
});

test('a refused assistant proposal is sent back to the model in English and shown to the person in their language', async () => {
    const { AssistantProposalError, validateAssistantProposal } = await import('../src/assistantOperations.mjs');
    const { describeAssistantProgress } = await import('../src/assistantProgress.mjs');
    const { messages: german } = await loadCatalog('de');
    let refused;
    try { validateAssistantProposal({ proposalVersion: 1, operations: [{ kind: 'addNode', ref: 'tank' }, { kind: 'deleteEverything' }] }); } catch (error) { refused = error; }
    assert.ok(refused instanceof AssistantProposalError);
    assert.equal(refused.message, 'Operation 2: Unsupported operation kind “deleteEverything”.');
    try {
        setLanguage('de', german);
        assert.equal(refused.message, 'Operation 2: Unsupported operation kind “deleteEverything”.', 'The model reads English, whatever the person reads.');
        assert.equal(localizedMessage(refused), 'Operation 2: Nicht unterstützte Art von Operation „deleteEverything“.');
        const { headline, notes } = describeAssistantProgress({ attempt: 2, attempts: 3, phase: 'receiving', outputCharacters: 5, fixingProblems: true, repairReason: localizedMessage(refused) }, 8);
        assert.equal(headline, 'Versuch 2 von 3: Das Modell korrigiert den Vorschlag… · 8 s');
        assert.deepEqual(notes, ['Die Engine hat Probleme im letzten Vorschlag gefunden, daher wurde das Modell gebeten, sie zu beheben: Operation 2: Nicht unterstützte Art von Operation „deleteEverything“.']);
    } finally {
        setLanguage('en');
    }
});

test('why an AI provider gave no answer is said in the person\'s language, in a window too, and stays English for the model', async () => {
    const { AssistantProviderError } = await import('../src/assistantProviders.mjs');
    const { messagePart } = await import('../src/i18n.mjs');
    const { messages: german } = await loadCatalog('de');
    const stopped = new AssistantProviderError(messagePart('assistant.remote.chatGptStopped', { reason: 'max_output_tokens' }), 'providerIncomplete');
    const malformed = new AssistantProviderError(messagePart('assistant.remote.malformedJson'), 'invalidProposalJson');
    const plain = new AssistantProviderError('Words as they are.', 'providerError');
    assert.equal(stopped.message, 'ChatGPT stopped before finishing (max_output_tokens).');
    assert.equal(stopped.code, 'providerIncomplete');
    assert.equal(plain.message, 'Words as they are.');
    assert.equal(plain.key, undefined);
    try {
        setLanguage('de', german);
        assert.equal(malformed.message, 'The AI provider returned malformed proposal JSON.', 'The model is sent the English to retry.');
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'aiGenerateProposal': Error: ${errorForWindow(stopped).message}`)), 'ChatGPT hat vor dem Ende aufgehört (max_output_tokens).');
        assert.equal(localizedMessage(new AssistantProviderError(messagePart('assistant.remote.chatGptStopped', { reason: 'none' }))), 'ChatGPT hat vor dem Ende aufgehört.');
        assert.equal(localizedMessage(plain), 'Words as they are.');
    } finally {
        setLanguage('en');
    }
});

test('why a project file cannot be opened is said in the person\'s language, on the desktop and on the web', async () => {
    const { decodeProjectFile, encodeProjectFile, ProjectFileError } = await import('../src/projectFile.mjs');
    const { decodeProjectContent } = await import('../src/browserProjectCodec.mjs');
    const { messages: german } = await loadCatalog('de');
    const failure = async (promise) => { try { await promise; } catch (error) { return error; } return null; };
    const notProject = await failure(decodeProjectFile(Buffer.from('not a project at all')));
    const webNotProject = await failure(decodeProjectContent(new TextEncoder().encode('not a project at all')));
    const locked = await encodeProjectFile(JSON.stringify({ format: 'konjugate', version: 1, nodes: [], edges: [] }), { password: 'right', scryptCost: 2 ** 14 });
    const wrongPassword = await failure(decodeProjectFile(locked, { password: 'wrong' }));
    assert.ok(notProject instanceof ProjectFileError);
    assert.equal(notProject.code, 'INVALID_FORMAT');
    assert.equal(notProject.message, 'This is not a Konjugate project file.');
    assert.equal(webNotProject.code, 'INVALID_FORMAT');
    assert.equal(wrongPassword.code, 'DECRYPTION_FAILED');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'openProject': Error: ${errorForWindow(notProject).message}`)), 'Dies ist keine Konjugate-Projektdatei.');
        assert.equal(localizedMessage(webNotProject), 'Dies ist keine Konjugate-Projektdatei.');
        assert.equal(localizedMessage(wrongPassword), 'Das Passwort ist falsch, oder das Projekt wurde verändert.');
    } finally {
        setLanguage('en');
    }
});

test('why an extension cannot be listed, installed or downloaded is said in the person\'s language', async () => {
    const { installFromRegistryEntry, RegistryClientError } = await import('../src/registryClient.mjs');
    const { messages: german } = await loadCatalog('de');
    let noPackages;
    try { await installFromRegistryEntry({ downloadUrl: 'https://example.com/a.zip', packages: [] }, { fetchImpl: async () => { throw new Error('no network in this test'); } }); } catch (error) { noPackages = error; }
    assert.ok(noPackages instanceof RegistryClientError);
    assert.equal(noPackages.code, 'NO_PACKAGES');
    assert.equal(noPackages.message, 'This registry entry lists no packages.');
    const tooOld = new RegistryClientError('packages.registry.noRecentRelease', {
        name: null, appVersion: '2.2.0', reason: messagePart('packages.registry.needsNewer', { name: null, version: '1.2.0', required: '2.3.0', appVersion: '2.2.0' })
    }, 'NO_COMPATIBLE_RELEASE');
    assert.equal(tooOld.message, 'No recent release of this package works with Konjugate 2.2.0. This package 1.2.0 needs Konjugate 2.3.0 or later; this is Konjugate 2.2.0.');
    const answered = new LocalizedError('launcher.download.answered', { host: 'example.com', status: 404 });
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(noPackages), 'Dieser Verzeichniseintrag nennt keine Pakete.');
        assert.equal(localizedMessage(new Error(`Error invoking remote method 'installRegistryEntry': Error: ${errorForWindow(tooOld).message}`)),
            'Keine aktuelle Version von diesem Paket funktioniert mit Konjugate 2.2.0. Dieses Paket 1.2.0 braucht Konjugate 2.3.0 oder neuer; dies ist Konjugate 2.2.0.');
        assert.equal(localizedMessage(answered), 'example.com antwortete mit 404.');
    } finally {
        setLanguage('en');
    }
});

test('a toolbox add-on\'s window is told why in the person\'s language, on the desktop and on the web', async () => {
    const { transportFailure, addressFailure } = await import('../src/webFetch.mjs');
    const { messages: german } = await loadCatalog('de');
    const allowed = new Set(['stooq.com']);
    const notFound = new LocalizedError('launcher.fetch.answered', { host: 'stooq.com', status: 404 });
    const stopped = transportFailure({ error: 'stopped' }, { host: 'stooq.com', allowed, timeoutMilliseconds: 30000 });
    let refused;
    try { addressFailure(new URL('https://example.com/data.csv'), allowed, 'download'); } catch (error) { refused = error; }
    assert.equal(notFound.message, 'stooq.com answered 404 (not found: check the symbol).');
    assert.equal(stopped.message, 'The answer from stooq.com stopped part way.');
    assert.equal(refused.message, 'This window may not download from example.com. It may reach: stooq.com.');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(notFound), 'stooq.com antwortete mit 404 (nicht gefunden: Prüfen Sie das Symbol).');
        assert.equal(localizedMessage(stopped), 'Die Antwort von stooq.com brach mittendrin ab.');
        assert.equal(localizedMessage(refused), 'Dieses Fenster darf nicht von example.com herunterladen. Erreichbar sind: stooq.com.');
        assert.equal(t('launcher.python.missing', { modules: formatList(['numpy', 'pandas']), count: 2, version: '3.12.1', path: '/usr/bin/python3', where: 'gefunden' }),
            'numpy und pandas sind in Python 3.12.1 unter /usr/bin/python3 nicht importierbar (gefunden).');
    } finally {
        setLanguage('en');
    }
});

test('an add-on made for a newer Konjugate, and one the web edition cannot run, are said in the person\'s language; its author\'s mistakes stay English', async () => {
    const { validateAddonManifest } = await import('../src/addonHost.mjs');
    const { webAddonRefusal } = await import('../src/webAddonBridge.mjs');
    const { messages: german } = await loadCatalog('de');
    const visualizer = { kind: 'resultVisualizer', apiVersion: 1, addonId: 'example.plot', name: 'Plot', version: '1.0.0', entry: 'index.html' };
    const launcher = { ...visualizer, kind: 'launcher', addonId: 'example.toolbox' };
    const refusedBy = (manifest) => { try { validateAddonManifest(manifest); } catch (error) { return error; } return null; };
    const newerLauncher = refusedBy({ ...launcher, requires: ['timeTravel'] });
    const newerVisualizer = refusedBy({ ...visualizer, requires: ['timeTravel', 'teleport'] });
    const incomplete = refusedBy({ ...launcher, name: '' });
    assert.equal(newerLauncher.message, 'This launcher needs timeTravel, which this version of Konjugate does not provide. Update Konjugate to use it.');
    assert.equal(newerVisualizer.message, 'This visualizer needs timeTravel and teleport, which this version of Konjugate does not provide. Update Konjugate to use it.');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(newerLauncher), 'Dieser Launcher braucht timeTravel, was diese Version von Konjugate nicht bietet. Aktualisieren Sie Konjugate, um ihn zu verwenden.');
        assert.equal(webAddonRefusal({ ...visualizer, requires: ['timeTravel'] }), 'Diese Ergebnis-Visualisierung braucht timeTravel, was diese Version von Konjugate nicht bietet. Aktualisieren Sie Konjugate, um sie zu verwenden.');
        assert.equal(webAddonRefusal({ kind: 'plugin' }), 'Dieses Add-on ist weder eine Ergebnis-Visualisierung noch ein Launcher, und nur diese Arten führt die Web-Edition aus.');
        assert.equal(t('launcher.web.checkPythonUnavailable'), 'Python zu prüfen ist in der Web-Edition noch nicht möglich. In der Desktop-App funktioniert es.');
        assert.equal(localizedMessage(incomplete), 'The launcher manifest is incomplete.', 'what the add-on\'s author got wrong stays English');
    } finally {
        setLanguage('en');
    }
});

test('the project window\'s last status lines and labels read in the person\'s language, counted and with what was added', async () => {
    const { messages: german } = await loadCatalog('de');
    const added = (values) => t('notices.fmu.added', { name: 'Dahlquist', reused: 'false', beside: '', built: 'false', ...values });
    assert.equal(added({}), 'Added Dahlquist');
    assert.equal(added({ reused: 'true', built: 'true' }), 'Added Dahlquist, from your library, built here from its sources');
    assert.equal(t('dialogs.componentLibrary.addedRelationships', { count: 1, template: 'Spring' }), 'Added 1 relationship from "Spring".');
    try {
        setLanguage('de', german);
        assert.equal(added({ reused: 'true' }), 'Dahlquist hinzugefügt, aus Ihrer Bibliothek');
        assert.equal(t('dialogs.componentLibrary.addedRelationships', { count: 3, template: 'Feder' }), '3 Beziehungen aus „Feder“ hinzugefügt.');
        assert.equal(t('canvas.clipboard.pasted', { count: 2 }), '2 Knoten eingefügt');
        assert.equal(t('canvas.label.stateCount', { count: 1 }), '1 Zustand');
        assert.equal(t('assistant.historyUsage', { count: 4, size: '12 KB' }), '4 Gespräche · 12 KB');
    } finally {
        setLanguage('en');
    }
});

test('a data log or logger table that cannot be read, and the assistant\'s errors, usage and exported conversation, are said in the person\'s language', async () => {
    const { DataLogReader, DataLogError } = await import('../src/dataLog.mjs');
    const { LoggerCsvError } = await import('../src/loggerCsv.mjs');
    const { AIConfigurationError } = await import('../src/aiConfigurationStore.mjs');
    const { localizedHeadline, plainAssistantError } = await import('../src/assistantFailure.mjs');
    const { describeUsage } = await import('../src/assistantUsage.mjs');
    const { conversationMarkdown } = await import('../src/assistantConversationMarkdown.mjs');
    const { messages: german } = await loadCatalog('de');
    const fromLog = (text) => {
        try {
            new DataLogReader().push(text);
            return null;
        } catch (error) {
            return error;
        }
    };
    const notLog = fromLog('time,x\n');
    assert.ok(notLog instanceof DataLogError);
    assert.equal(notLog.line, 1);
    assert.match(notLog.message, /^Line 1: A Konjugate data log starts with/);
    const notZone = new LoggerCsvError(0, 'loggerCsv.notZone', { zone: 'Mars' });
    const notNumber = new LoggerCsvError(7, 'loggerCsv.notNumber', { value: 'hoch', column: 'T', words: 'true' });
    assert.equal(notNumber.message, 'Line 7: "hoch" in T is not a number or one of the words given values.');
    const noModel = new AIConfigurationError(messagePart('assistant.configuration.noneSetUp'), 'noConfiguration');
    assert.equal(noModel.message, 'No model is set up for the assistant yet. Set one up in Settings › Model assistant.');
    assert.equal(noModel.code, 'noConfiguration');
    const busy = plainAssistantError('The AI provider returned HTTP 529: Overloaded');
    assert.equal(localizedHeadline(busy), 'The provider is busy just now.');
    const geminiKey = plainAssistantError(`The AI provider returned HTTP 401: {"error":{"message":"API key expired"}} ${englishText('assistant.remote.geminiOldKey')}`);
    assert.equal(geminiKey.hintKey, 'assistant.remote.geminiOldKey');
    const used = { inputTokens: 1234, cachedInputTokens: 900, outputTokens: 310, costUsd: 0, premiumRequests: 0 };
    assert.equal(describeUsage(used, 'claudeCode'), '1.2k tokens in (900 cached) · 310 out · from your Claude plan');
    const conversation = { title: 'Federn', turns: [{ request: 'Eine Feder', createdAt: 0, outcome: { kind: 'applied', text: 'Applied: added a spring' }, reply: { responseKind: 'proposal', operations: [{}, {}] } }] };
    assert.match(conversationMarkdown(conversation, { exportedAt: 0, formatTime: () => 'T' }), /\*\*Applied\*\*: added a spring\n\nThe proposal had 2 operations\./);
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(notLog), 'Zeile 1: Ein Konjugate-Datenprotokoll beginnt mit „# konjugate data log: 1“.');
        assert.equal(localizedMessage(notZone), '„Mars“ ist keine Zeitzone: Verwenden Sie einen Namen wie Europe/Berlin oder UTC oder einen Versatz wie +01:00.');
        assert.equal(localizedMessage(notNumber), 'Zeile 7: „hoch“ in T ist keine Zahl und keines der Wörter, denen Werte zugeordnet sind.');
        assert.equal(localizedMessage(noModel), 'Für den Assistenten ist noch kein Modell eingerichtet. Richten Sie eines unter Einstellungen › Modellassistent ein.');
        assert.equal(localizedHeadline(busy), 'Der Anbieter ist gerade ausgelastet.');
        assert.match(localizedHeadline(geminiKey), /^Der Anbieter hat die Anmeldung oder den Schlüssel nicht akzeptiert\. Wenn der Schlüssel schon vor einiger Zeit/);
        assert.equal(describeUsage(used, 'claudeCode'), '1.2k Token gelesen (900 aus dem Cache) · 310 geschrieben · aus Ihrem Claude-Tarif');
        assert.match(conversationMarkdown(conversation, { exportedAt: 0, formatTime: () => 'T' }), /\*\*Angewendet\*\*: added a spring\n\nDer Vorschlag hatte 2 Änderungen\./);
    } finally {
        setLanguage('en');
    }
});

test('why the engine stopped, an FMU cannot be built or does not step evenly, a plugin cannot run and a model cannot be exported, in the person\'s language', async () => {
    const { missingCompilerMessage, missingFlavorMessage } = await import('./engine/fixtures/fmuSourceBuildReference.mjs');
    const { fmuStepSentences } = await import('../src/fmuSteps.mjs');
    const { PluginResolutionError } = await import('../src/pluginReferences.mjs');
    const { doubleLiteral } = await import('../src/codeExport.mjs');
    const { messages: german } = await loadCatalog('de');
    const exited = new LocalizedError('engine.process.exited', { code: '4' });
    const check = { problems: [{ name: 'Federung', fmuName: 'springMassDamper', internalStep: 0.01, step: 0.015 }], disagree: [] };
    const plugin = new PluginResolutionError(messagePart('packages.plugin.needsNewerKonjugate', { plugin: 'example.helloProvider', version: '0.1.0', required: '1.2.0', running: '1.1.0' }), 'PLUGIN_INCOMPATIBLE');
    const notFinite = (() => {
        try {
            doubleLiteral(Number.NaN);
        } catch (error) {
            return error;
        }
    })();
    assert.equal(exited.message, 'The engine exited with code 4.');
    assert.match(missingFlavorMessage('linux', ['gcc', 'clang']), /^Building this FMU needs GCC or clang, which this computer does not have\. Building this FMU needs a C compiler\. .* Settings › Providers\.$/);
    assert.match(fmuStepSentences(check)[0], /^The FMU in 'Federung' steps by 0\.01 s inside/);
    assert.equal(plugin.message, 'Plugin example.helloProvider 0.1.0 needs Konjugate 1.2.0 or later; this is Konjugate 1.1.0. Update or reinstall it from Extensions before running this model.');
    assert.equal(notFinite.message, 'Cannot embed a non-finite constant (NaN) in generated code.');
    try {
        setLanguage('de', german);
        assert.equal(localizedMessage(exited), 'Die Engine wurde mit Code 4 beendet.');
        assert.match(missingCompilerMessage('darwin'), /^Um diese FMU zu bauen, werden die Befehlszeilenwerkzeuge von Apple benötigt\./);
        assert.match(missingFlavorMessage('linux', ['gcc', 'clang']), /^Um diese FMU zu bauen, wird GCC oder clang benötigt/);
        assert.match(fmuStepSentences(check)[0], /^Die FMU in ‚Federung‘ rechnet intern mit Schritten von 0\.01 s/);
        assert.equal(localizedMessage(plugin), 'Das Plugin example.helloProvider 0.1.0 braucht Konjugate 1.2.0 oder neuer; dies ist Konjugate 1.1.0. Aktualisieren oder installieren Sie es unter Erweiterungen neu, bevor Sie dieses Modell laufen lassen.');
        assert.equal(localizedMessage(notFinite), 'Eine nicht endliche Konstante (NaN) kann nicht in erzeugten Code geschrieben werden.');
    } finally {
        setLanguage('en');
    }
});

test('why units cannot be converted, when updates were checked, a program\'s bindings and the stability findings\' times, in the person\'s language', async () => {
    const { unitConversion } = await import('../src/units.mjs');
    const { nameList } = await import('../src/integrationMethods.mjs');
    const { describeCheckedAt, describeUpdateStatus } = await import('../src/updatePanel.mjs');
    const { stabilityGroupWhen } = await import('../src/stabilityFindingGroups.mjs');
    const { programBindingsProblem } = await import('../src/objectiveTemplates.mjs');
    const { messages: german } = await loadCatalog('de');
    const now = Date.now();
    const available = { source: 'other', running: '1.1.8', state: 'available', latest: { version: '2.0.0', url: 'https://example.org' }, skipped: false, lastAttemptFailed: false, error: null };
    assert.equal(unitConversion('kPa', 'degC').error, 'kPa is a pressure, and degC a temperature: one cannot be turned into the other.');
    assert.equal(unitConversion('m', 'rad').error, 'm is a length, and rad an angle: one cannot be turned into the other.');
    assert.equal(nameList(['a', 'b', 'c', 'd', 'e', 'f'], 4), 'a, b, c, d and 2 more');
    assert.equal(describeCheckedAt(now - 5 * 60_000, now, t), 'Checked 5 minutes ago.');
    assert.equal(describeUpdateStatus(available, t).headline, 'Konjugate 2.0.0 is available.');
    assert.equal(stabilityGroupWhen({ count: 2, firstTime: 1, lastTime: 2 }, (time) => `${time} s`), '2 times, from 1 s to 2 s');
    try {
        setLanguage('de', german);
        assert.equal(unitConversion('kPa', 'degC').error, 'kPa ist ein Druck und degC eine Temperatur: Das eine lässt sich nicht in das andere umrechnen.');
        assert.equal(unitConversion('m', 'rad').error, 'm ist eine Länge und rad ein Winkel: Das eine lässt sich nicht in das andere umrechnen.');
        assert.equal(nameList(['a', 'b', 'c', 'd', 'e', 'f'], 4), 'a, b, c, d und 2 weitere');
        assert.equal(nameList(['a', 'b', 'c']), 'a, b und c');
        assert.equal(describeCheckedAt(now - 5 * 60_000, now, t), 'Vor 5 Minuten geprüft.');
        assert.equal(describeUpdateStatus(available, t).headline, 'Konjugate 2.0.0 ist verfügbar.');
        assert.equal(stabilityGroupWhen({ count: 2, firstTime: 1, lastTime: 2 }, (time) => `${time} s`), '2-mal, von 1 s bis 2 s');
        assert.equal(programBindingsProblem([{ key: 'simulated', kind: 'state', id: null }]), '„simulated“ ist noch mit nichts verknüpft.');
    } finally {
        setLanguage('en');
    }
});

test('why a formula cannot be read or run is said in the person\'s language, its LaTeX as written', async () => {
    const { readLatex } = await import('../src/latexReader.mjs');
    const { messages: german } = await loadCatalog('de');
    const errors = (latex) => readLatex(latex, [{ symbol: 'x' }]).errors.join(' ');
    assert.equal(errors('x^23'), '^23 shows only 2 in the superscript; write ^{23} or ^{2}3.');
    assert.equal(errors('ex'), 'Unknown symbol: ex. For e times x, with e Euler\'s number, write \\cdot or \\, between them.');
    try {
        setLanguage('de', german);
        assert.equal(errors(''), 'Geben Sie einen Ausdruck ein.');
        assert.equal(errors('x^23'), '^23 zeigt nur 2 in der Hochstellung; schreiben Sie ^{23} oder ^{2}3.');
        assert.equal(errors('q + w'), 'Unbekannte Symbole: q, w.');
        assert.equal(errors('ex'), 'Unbekanntes Symbol: ex. Für e mal x, mit e als Eulerscher Zahl, schreiben Sie \\cdot oder \\, dazwischen.');
        assert.equal(errors('\\max(x)'), 'max nimmt zwei oder mehr Argumente: max(a, b).');
        assert.equal(errors('\\begin{cases} 1 & x>0 \\end{cases}'), 'Eine Fallunterscheidung braucht einen abschließenden Zweig \\text{otherwise}.');
    } finally {
        setLanguage('en');
    }
});

test('a replayed output\'s summary, the assistant\'s proposed changes and the suggested local models are said in the person\'s language', async () => {
    const { replaySentence } = await import('../src/dataLogReplay.mjs');
    const { suggestedLocalModels } = await import('../src/suggestedLocalModels.mjs');
    const { messages: german } = await loadCatalog('de');
    const comparison = { tolerance: 0.5, stretches: [{ from: 10, to: 12 }, { from: 20, to: 21 }], rms: 0.2, largest: { error: -0.9, time: 11 }, stray: 1 };
    const sentence = () => replaySentence('Temperature', '°C', comparison, { duration: 60, leftOut: 2 });
    const english = sentence();
    assert.match(english, /^Temperature stayed within 0\.5 °C for .*, then left it \(out of step 2 times, .* in all\)\. Typical miss 0\.2 °C, largest 0\.9 °C at .*\. 1 reading outside it on its own was taken as noise\. 2 bad readings were left out\.$/);
    assert.equal(suggestedLocalModels[0].badge, 'Recommended');
    try {
        setLanguage('de', german);
        assert.match(sentence(), /^Temperature blieb .* lang innerhalb von 0\.5 °C und verließ es dann \(2-mal abweichend, insgesamt .*\)\. Typische Abweichung 0\.2 °C, größte 0\.9 °C bei .*\. 1 einzelner Messwert außerhalb davon wurde als Rauschen gewertet\. 2 fehlerhafte Messwerte wurden weggelassen\.$/);
        assert.equal(suggestedLocalModels[0].badge, 'Empfohlen');
        assert.equal(suggestedLocalModels[1].description, 'Schneller, stellt aber mehr Rückfragen, als nötig wären.');
    } finally {
        setLanguage('en');
    }
});

test('a reference outside a template is said whole in each language, its preposition and article contracted where the language does', async () => {
    const { fragmentTemplateProblems } = await import('../src/componentTemplate.mjs');
    const fragment = { nodes: [{ id: 1, name: 'Tank', states: [], sourceNodeId: 9, readsStateId: 12 }], edges: [], sharedParameters: [] };
    const describeReference = (key) => (key === 'sourceNodeId' ? { kind: 'node', name: 'Plant' } : { kind: 'state', state: 'Level', node: 'Plant' });
    assert.deepEqual(fragmentTemplateProblems(fragment, { describeReference }), [
        'Node "Tank" refers to the node "Plant", which is not in the template.',
        'Node "Tank" refers to the state "Level" of the node "Plant", which is not in the template.'
    ]);
    // Without words for it, the key and the id, as the file writes them.
    assert.deepEqual(fragmentTemplateProblems(fragment), ['Node "Tank" refers to sourceNode 9, which is not in the template.', 'Node "Tank" refers to readsState 12, which is not in the template.']);
    const said = {
        de: ['Der Knoten „Tank“ verweist auf den Knoten „Plant“; das ist nicht Teil der Vorlage.', 'Der Knoten „Tank“ verweist auf den Zustand „Level“ des Knotens „Plant“; das ist nicht Teil der Vorlage.'],
        es: ['El nodo «Tank» hace referencia al nodo «Plant», que no está en la plantilla.', 'El nodo «Tank» hace referencia al estado «Level» del nodo «Plant», que no está en la plantilla.'],
        fr: ['Le nœud «\u00a0Tank\u00a0» fait référence au nœud «\u00a0Plant\u00a0», qui n’est pas dans le gabarit.', 'Le nœud «\u00a0Tank\u00a0» fait référence à l’état «\u00a0Level\u00a0» du nœud «\u00a0Plant\u00a0», qui n’est pas dans le gabarit.'],
        it: ['Il nodo «Tank» fa riferimento al nodo «Plant», che non è nel template.', 'Il nodo «Tank» fa riferimento allo stato «Level» del nodo «Plant», che non è nel template.'],
        'pt-BR': ['Nó “Tank” se refere ao nó “Plant”, que não está no template.', 'Nó “Tank” se refere ao estado “Level” do nó “Plant”, que não está no template.']
    };
    try {
        for (const [code, expected] of Object.entries(said)) {
            setLanguage(code, (await loadCatalog(code)).messages);
            assert.deepEqual(fragmentTemplateProblems(fragment, { describeReference }), expected, code);
        }
    } finally {
        setLanguage('en');
    }
});

test('what saving a linked component asks about reads as one sentence in German and Italian, and a kind and a name are told apart in German', async () => {
    const { linkedChangeWarning } = await import('../src/rootPortTerminals.mjs');
    const conflicts = [{ name: 'Inlet', change: 'removed' }, { name: 'reference', change: 'changed' }];
    try {
        setLanguage('de', (await loadCatalog('de')).messages);
        assert.equal(linkedChangeWarning(conflicts, ['Heated room']), 'Speichern ändert seine Schnittstelle: 1 geöffnetes Projekt, das diese Datei verknüpft (Heated room), wird zu dem Entfernen von ‚Inlet‘ und der Änderung an ‚reference‘ gefragt.');
        assert.equal(t('cardEdit.addedTo', { kind: 'state', name: 'Neuer Zustand', owner: 'Mass' }), 'Zustand „Neuer Zustand“ zu Mass hinzugefügt');
        assert.equal(t('cardEdit.renamed', { kind: 'state', from: 'Neuer Zustand', to: 'Batman' }), 'Zustand „Neuer Zustand“ in „Batman“ umbenannt');
        setLanguage('it', (await loadCatalog('it')).messages);
        assert.match(linkedChangeWarning(conflicts, ['Heated room']), / riguardo alla rimozione di «Inlet» e alla modifica di «reference»\.$/);
        assert.match(linkedChangeWarning(conflicts), / riguardo alla rimozione di «Inlet» e alla modifica di «reference»\.$/);
    } finally {
        setLanguage('en');
    }
});

test('a value a person set is shown with every digit and the language\'s decimal separator; a list without "and" takes the language\'s separator', async () => {
    const { formatExactNumber, joinList, listSeparator } = await import('../src/i18n.mjs');
    assert.equal(formatExactNumber(-273.15), '-273.15');
    assert.equal(formatExactNumber(1.5e-7), '1.5e-7');
    assert.equal(listSeparator(), ', ');
    try {
        setLanguage('de', (await loadCatalog('de')).messages);
        assert.equal(formatExactNumber(-273.15), '-273,15');
        assert.equal(formatExactNumber(0.123456789012), '0,123456789012');
        assert.equal(formatExactNumber(1.5e-7), '1,5e-7');
        setLanguage('ja', (await loadCatalog('ja')).messages);
        assert.equal(formatExactNumber(-273.15), '-273.15');
        assert.equal(joinList(['Furnace', 'Cooling']), 'Furnace、Cooling');
    } finally {
        setLanguage('en');
    }
});

// The packaged main process is src/i18n.mjs bundled by esbuild (scripts/bundlePackagedApp.mjs), where an import() of a file the bundle
// lacks throws at once instead of rejecting: every language, the ones without a .sources.json included, must still load there.
test('every language loads in the bundled main process, with or without a reviewed .sources.json', async () => {
    const { build } = await import('esbuild');
    const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const result = await build({
        entryPoints: [new URL('../src/i18n.mjs', import.meta.url).pathname], bundle: true, format: 'esm', platform: 'node', target: 'node24', write: false, logLevel: 'error'
    });
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-i18n-bundle-'));
    try {
        const file = join(folder, 'i18n.mjs');
        await writeFile(file, result.outputFiles[0].contents);
        const bundled = await import(pathToFileURL(file).href);
        for (const language of bundled.languages) {
            const { messages } = await bundled.loadCatalog(language.code);
            assert.ok(Object.keys(messages).length > 1000, `${language.code} gave no catalog when bundled.`);
        }
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});

// The language picker says Restart now in the language picked as well as the one in use: a message from another language's catalog,
// with that language's numbers, and the English where that catalog lacks the key.
test('a message is said in a language other than the current one, falling back to English', () => {
    const before = currentLanguage();
    assert.equal(messageIn('de', { 'language.restartNow': 'Jetzt neu starten' }, 'language.restartNow'), 'Jetzt neu starten');
    assert.equal(messageIn('de', { greeting: '{count, number} Schritte' }, 'greeting', { count: 1234.5 }), '1.234,5 Schritte');
    assert.equal(messageIn('de', {}, 'language.restartNow'), 'Restart now');
    assert.equal(currentLanguage(), before, 'Saying a message in another language changed the current one.');
});
