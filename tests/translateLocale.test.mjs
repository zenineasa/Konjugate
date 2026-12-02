/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Translation in context (scripts/translateLocale.mjs): what it gathers for each message to translate, what its check finds, and
// what apply writes; on German as it is and on a small made-up French. And the skim report beside x-dot (tests/interactionLanguage.mjs).

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { apply, check, glossaryTerms, prepare, roomFor, spotCheck } from '../scripts/translateLocale.mjs';
import { englishHash } from '../src/i18n.mjs';
import { screenshotPrefix, skimReport } from './interactionLanguage.mjs';

const json = (value) => `${JSON.stringify(value, null, 4)}\n`;

test('German has nothing to translate: every message is there, from today\'s English', async () => {
    const drafts = await mkdtemp(join(tmpdir(), 'konjugate-drafts-'));
    try {
        const prepared = await prepare('de', { drafts });
        assert.equal(prepared.messages, 0);
        assert.deepEqual((await readdir(drafts)).filter((name) => name.endsWith('.json')), []);
        const checked = await check('de', { drafts });
        assert.deepEqual([checked.errors, checked.done, checked.left], [[], [], []]);
    } finally {
        await rm(drafts, { recursive: true, force: true });
    }
});

const english = {
    'counts.file': '{count, plural, one {# file} other {# files}}',
    'frame.save': 'Save',
    'frame.title': 'Open {name}',
    'run.relationship': 'The relationship stopped the run.'
};

async function frenchFixture() {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-translate-'));
    const files = {
        'locales/areas.json': { areas: [{ name: 'app', about: 'The frame.', prefixes: ['frame', 'counts'] }, { name: 'run', about: 'Runs.', prefixes: ['run'] }] },
        'locales/glossary.json': { terms: [{ term: 'relationship', meaning: 'An edge.', de: 'Beziehung', fr: 'relation' }, { term: 'file', meaning: 'A file.', de: null, fr: null }] },
        'locales/en/app.json': { 'counts.file': english['counts.file'], 'frame.save': english['frame.save'], 'frame.title': english['frame.title'] },
        'locales/en/app.context.json': { 'frame.save': 'The toolbar button; at most 12 characters.' },
        'locales/en/run.json': { 'run.relationship': english['run.relationship'] },
        'locales/fr/app.json': { 'frame.save': 'Enregistrer' },
        'locales/fr/run.json': {}
    };
    for (const [name, content] of Object.entries(files)) {
        await mkdir(dirname(join(directory, name)), { recursive: true });
        await writeFile(join(directory, name), json(content));
    }
    await mkdir(join(directory, 'glossary'));
    await writeFile(join(directory, 'glossary', 'fr.md'), '# French\n\n### file\n\nA file on disk.\n\n- **Recommended:** fichier (as everywhere)\n- **Your choice:** \n');
    await mkdir(join(directory, 'source'));
    await writeFile(join(directory, 'source', 'frame.mjs'), "t('frame.title', { name });\nconst word = t(`counts.${kind}`, { count });\n<div data-i18n-attr=\"title:run.relationship\"></div>\n");
    const options = { localesDirectory: join(directory, 'locales'), sourceDirectory: join(directory, 'source'), glossaryDirectory: join(directory, 'glossary'), drafts: join(directory, 'drafts') };
    return { directory, options };
}

const readDraft = async (options, area) => JSON.parse(await readFile(join(options.drafts, `${area}.json`), 'utf8'));
const fill = async (options, area, translations) => {
    const draft = await readDraft(options, area);
    for (const [key, [translation, backTranslation]] of Object.entries(translations)) Object.assign(draft.messages[key], { translation, backTranslation });
    await writeFile(join(options.drafts, `${area}.json`), json(draft));
};

test('a language is prepared, checked and applied, message by message, in context', async () => {
    const { directory, options } = await frenchFixture();
    try {
        // What is missing, each with its English, its note, its room, its plural cases, the glossary's words and where the code uses it.
        const prepared = await prepare('fr', options);
        assert.deepEqual(prepared.areas, { app: 2, run: 1 });
        const app = await readDraft(options, 'app');
        assert.equal(app.about, 'The frame.');
        assert.deepEqual(app.messages['counts.file'].pluralCases, ['one', 'many', 'other']);
        assert.deepEqual(app.messages['counts.file'].terms, [{ term: 'file', word: 'fichier', status: 'recommended' }]);
        assert.match(app.messages['counts.file'].usedIn[0], /frame\.mjs:2 \(built from counts\.…\)$/);
        assert.match(app.messages['frame.title'].usedIn[0], /frame\.mjs:1$/);
        const run = await readDraft(options, 'run');
        assert.deepEqual(run.messages['run.relationship'].terms, [{ term: 'relationship', word: 'relation', status: 'decided' }]);
        assert.match(run.messages['run.relationship'].usedIn[0], /frame\.mjs:3$/);
        assert.match(await readFile(join(options.drafts, 'README.md'), 'utf8'), /\| relationship \| relation \| decided \|/);

        // Mistakes: a value left out, a plural case missing, the decided word not used. Apply changes nothing.
        await fill(options, 'app', {
            'counts.file': ['{count, plural, one {# fichier} other {# fichiers}}', '# files'],
            'frame.title': ['Ouvrir', '']
        });
        await fill(options, 'run', { 'run.relationship': ['Le lien a arrêté la simulation.', 'The link stopped the run.'] });
        const wrong = await check('fr', options);
        assert.equal(wrong.errors.length, 3, wrong.errors.join('\n'));
        assert.ok(wrong.errors.some((error) => /counts\.file's \{count, plural\} has no many case/.test(error)));
        assert.ok(wrong.errors.some((error) => /frame\.title leaves out \{name\}/.test(error)));
        assert.ok(wrong.errors.some((error) => /run\.relationship translates "relationship" without the glossary's decided "relation"/.test(error)));
        assert.ok(wrong.warnings.some((warning) => /frame\.title has no back translation/.test(warning)));
        assert.equal((await apply('fr', options)).applied, 0);
        assert.deepEqual(JSON.parse(await readFile(join(options.localesDirectory, 'fr', 'app.json'), 'utf8')), { 'frame.save': 'Enregistrer' });

        // Put right: applied into each area's file in key order, with the English each was drafted from.
        await fill(options, 'app', {
            'counts.file': ['{count, plural, one {# fichier} many {# de fichiers} other {# fichiers}}', '{count, plural, one {# file} other {# files}}'],
            'frame.title': ['Ouvrir {name}', 'Open {name}']
        });
        await fill(options, 'run', { 'run.relationship': ['La relation a arrêté la simulation.', 'The relationship stopped the simulation.'] });
        const applied = await apply('fr', options);
        assert.deepEqual([applied.errors, applied.applied, applied.left], [[], 3, []]);
        const frenchApp = await readFile(join(options.localesDirectory, 'fr', 'app.json'), 'utf8');
        assert.deepEqual(Object.keys(JSON.parse(frenchApp)), ['counts.file', 'frame.save', 'frame.title']);
        const drafted = JSON.parse(await readFile(join(options.localesDirectory, 'fr.drafted.json'), 'utf8'));
        assert.deepEqual(drafted, { 'counts.file': englishHash(english['counts.file']), 'frame.title': englishHash(english['frame.title']), 'run.relationship': englishHash(english['run.relationship']) });
        assert.match(await readFile(join(options.drafts, 'backTranslation.md'), 'utf8'), /\| counts\.file \|/);

        // Nothing left; then an English changed is found again, with the translation it had.
        await rm(options.drafts, { recursive: true });
        assert.equal((await prepare('fr', options)).messages, 0);
        await writeFile(join(options.localesDirectory, 'en', 'app.json'), json({ 'counts.file': english['counts.file'], 'frame.save': 'Save', 'frame.title': 'Open {name} again' }));
        assert.deepEqual((await prepare('fr', options)).areas, { app: 1 });
        const again = (await readDraft(options, 'app')).messages['frame.title'];
        assert.deepEqual([again.why, again.current], ['draftedFromOlderEnglish', 'Ouvrir {name}']);
        // A draft prepared before the English changed is not applied.
        await writeFile(join(options.localesDirectory, 'en', 'app.json'), json({ 'counts.file': english['counts.file'], 'frame.save': 'Save', 'frame.title': 'Open {name} once more' }));
        await fill(options, 'app', { 'frame.title': ['Ouvrir {name} encore', 'Open {name} again'] });
        assert.match((await check('fr', options)).errors[0], /frame\.title's English has changed since it was prepared/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a hard limit is an error, a label\'s usual room only a warning', async () => {
    const { directory, options } = await frenchFixture();
    try {
        await writeFile(join(options.localesDirectory, 'fr', 'app.json'), json({}));
        await prepare('fr', options);
        assert.deepEqual((await readDraft(options, 'app')).messages['frame.save'].room, { maxLength: 12, hard: true });
        await fill(options, 'app', { 'frame.save': ['Enregistrer le projet', 'Save the project'] });
        assert.match((await check('fr', options)).errors.join('\n'), /frame\.save is 21 characters, over its limit of 12/);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
    assert.deepEqual(roomFor('Open', ''), { maxLength: 10, hard: false });
    assert.equal(roomFor('The run stopped. Try a smaller step.', ''), null);
});

test('the glossary\'s words: decided in glossary.json, else the reviewer\'s choice, else the recommendation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-glossary-'));
    try {
        await mkdir(join(directory, 'docs'));
        await writeFile(join(directory, 'glossary.json'), json({ terms: [{ term: 'node', fr: 'nœud' }, { term: 'run', fr: null }, { term: 'state', fr: null }, { term: 'twin', fr: null }] }));
        await writeFile(join(directory, 'docs', 'fr.md'), [
            '### node', '- **Recommended:** nœud', '- **Your choice:** ', '',
            '### run', '- **Recommended:** simulation (exécution would sound like a program)', '- **Your choice:** calcul', '',
            '### state', '- **Recommended:** état', '- **Your choice:** ok', '',
            '### twin', '- **Recommended:** keep', '- **Your choice:** '
        ].join('\n'));
        const terms = await glossaryTerms('fr', { localesDirectory: directory, glossaryDirectory: join(directory, 'docs') });
        assert.deepEqual(terms.map(({ term, word, status }) => [term, word, status]), [
            ['node', 'nœud', 'decided'], ['run', 'calcul', 'chosen'], ['state', 'état', 'recommended'], ['twin', 'twin', 'recommended']
        ]);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('the back-translation list takes plurals and selects, glossary terms and the longest first', () => {
    const entries = Array.from({ length: 200 }, (_, index) => [`key.${index}`, { english: `Message ${index}` }]);
    entries[150][1] = { english: '{count, plural, one {# file} other {# files}}' };
    entries[160][1] = { english: 'A node', terms: [{ term: 'node' }] };
    entries[170][1] = { english: 'x'.repeat(500) };
    const chosen = spotCheck(entries, 20).map(([key]) => key);
    assert.equal(chosen.length, 20);
    assert.deepEqual(chosen.slice(0, 3), ['key.150', 'key.160', 'key.170']);
});

test('the skim report puts a language\'s screenshots and findings beside x-dot\'s, scenario by scenario', () => {
    const scenario = (name, audit, status = 'passed') => ({ name, status, message: '', checks: [], audit });
    const clean = { untranslated: [], clipped: [], overlapping: [], counts: { untranslated: 0, clipped: 0, overlapping: 0 } };
    const french = { language: 'fr', scenarios: [scenario('opens a project', { ...clean, clipped: [{ where: 'button#run', text: 'Lancer la simul' }], counts: { ...clean.counts, clipped: 1 } }), scenario('runs it', clean)] };
    const dot = { language: 'x-dot', scenarios: [scenario('opens a project', clean), scenario('runs it', { ...clean, untranslated: [{ where: 'span.unit', text: 'kg' }], counts: { ...clean.counts, untranslated: 1 } }, 'failed')] };
    assert.equal(screenshotPrefix(1, 'runs it'), '002-runs-it');
    const report = skimReport(french, dot, {
        fr: ['001-opens-a-project-main.png', '002-runs-it-main.png', '002-runs-it-results.png'],
        'x-dot': ['001-opens-a-project-main.png']
    }, { fr: 'interaction-fr', 'x-dot': 'interaction-x-dot' });
    assert.match(report, /^# fr on screen, beside x-dot/);
    assert.match(report, /found in fr: 1 cut off, 0 overlapping; in x-dot: 0 cut off, 0 overlapping/);
    assert.match(report, /## opens a project\n\n\*\*fr\*\*: \[main\]\(interaction-fr\/screenshots\/001-opens-a-project-main\.png\)\n\n- cut off: `button#run` Lancer la simul/);
    assert.match(report, /## runs it\n\n\*\*fr\*\*: \[main\]\(interaction-fr\/screenshots\/002-runs-it-main\.png\), \[results\]\([^)]*\); nothing found\n\n\*\*x-dot\*\*: no screenshot\n\n- failed\n- still in English: `span\.unit` kg/);
    // Without x-dot, the language alone.
    assert.doesNotMatch(skimReport(french, null, { fr: [] }, { fr: 'interaction-fr' }), /x-dot/);
});
