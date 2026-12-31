/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The README's translations (scripts/readmeTranslations.mjs): each in step with ReadMe.md and the sources it is made from, its links
// resolving from readme/, its code, maths and link targets those of the English, and a tour animation for each.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
    checkReadmes, englishSections, languageLine, readmePath, readmeState, rewriteLinks, rootDirectory, speedSection, stampReadmeVersion, tourPaths, translatedReadme,
    translatedSections
} from '../scripts/readmeTranslations.mjs';

const read = (path) => readFile(join(rootDirectory, path), 'utf8');

test('every README version is as ReadMe.md and readme/translations/ make it', async () => {
    const { problems } = await checkReadmes();
    assert.deepEqual(problems, [], 'Run node scripts/readmeTranslations.mjs after changing ReadMe.md or a translation.');
});

test('every language of the app has a README translation and a tour animation', async () => {
    const { languages } = JSON.parse(await read('src/locales/languages.json'));
    for (const { code } of languages) {
        for (const path of [readmePath(code), ...tourPaths(code), ...(code === 'en' ? [] : [`readme/translations/${code}.md`, `readme/translations/${code}.json`])]) {
            assert.ok(existsSync(join(rootDirectory, path)), `${path} is missing.`);
        }
    }
    const files = (await readdir(join(rootDirectory, 'readme'))).filter((name) => name.endsWith('.md'));
    assert.deepEqual(files.sort(), languages.filter(({ code }) => code !== 'en').map(({ code }) => `ReadMe.${code}.md`).sort(), 'readme/ holds one ReadMe.<code>.md per language and nothing else.');
});

// Every link a reader can follow or an image the page shows, outside code: markdown links and images, href, src and srcset.
function linkTargets(markdown) {
    const targets = [];
    let inFence = false;
    for (const line of markdown.split('\n')) {
        if (/^\s*```/.test(line)) inFence = !inFence;
        if (inFence) continue;
        const prose = line.replace(/`[^`]*`/g, '');
        for (const match of prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) targets.push(match[1]);
        for (const match of prose.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)) targets.push(match[1]);
    }
    return targets;
}

test('every relative link in every README resolves', async () => {
    const pages = ['ReadMe.md', ...(await readdir(join(rootDirectory, 'readme'))).filter((name) => name.endsWith('.md')).map((name) => `readme/${name}`)];
    for (const page of pages) {
        const targets = linkTargets(await read(page)).filter((target) => !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target));
        assert.ok(targets.length > 20, `${page} links to the docs, examples and images.`);
        for (const target of targets) {
            const path = join(rootDirectory, dirname(page), decodeURI(target.split('#')[0]));
            assert.ok(existsSync(path), `${page} links to ${target}, which is not there.`);
        }
    }
});

// What a translation keeps as the English has it: code blocks, maths and where each link goes (a badge's picture, whose label is
// translated, aside).
function untouched(text) {
    const fences = [...text.matchAll(/^```[^\n]*\n[\s\S]*?^```$/gm)].map((match) => match[0]);
    const prose = text.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, '');
    const maths = [...prose.matchAll(/\$[^$\n]+\$/g)].map((match) => match[0]);
    const inlineCode = [...prose.matchAll(/`[^`\n]+`/g)].map((match) => match[0]);
    const links = linkTargets(text).filter((target) => !target.startsWith('https://img.shields.io/'));
    return { fences, maths: maths.sort(), inlineCode: inlineCode.sort(), links: links.sort() };
}

test('each translated section keeps the English code, maths and link targets', async () => {
    const state = await readmeState();
    for (const translation of state.translations) {
        for (const section of state.sections) {
            const translated = translation.byId.get(section.id);
            if (!translated || translation.behind.includes(section.id)) continue;
            assert.deepEqual(untouched(translated.text), untouched(section.text), `readme/translations/${translation.code}.md, section ${section.id}, changes code, maths or a link of the English.`);
            const badges = (text) => [...text.matchAll(/src="https:\/\/img\.shields\.io\/[^"]*"/g)].length;
            assert.equal(badges(translated.text), badges(section.text), `readme/translations/${translation.code}.md, section ${section.id}: one badge per English badge.`);
        }
    }
});

test('a paragraph is one line: no translation is hard-wrapped', async () => {
    for (const name of (await readdir(join(rootDirectory, 'readme/translations'))).filter((file) => file.endsWith('.md'))) {
        const text = await read(`readme/translations/${name}`);
        const english = await read('ReadMe.md');
        const lines = (markdown) => markdown.replace(/^```[^\n]*\n[\s\S]*?^```$/gm, '').split('\n').filter((line) => line.trim() && !/^\s*(?:<|#|-|\||>|\*\*|!\[)/.test(line)).length;
        // As many prose lines as the English, give or take its copyright line and line of languages.
        assert.ok(Math.abs(lines(text) - lines(english)) <= 2, `${name} has ${lines(text)} prose lines, the English ${lines(english)}: a paragraph was wrapped or split.`);
    }
});

test('the line of languages names each in itself, its own in bold, and links the rest from where the page is', () => {
    assert.equal(languageLine('en', ['en', 'de', 'pt-BR']), '**English** · [Deutsch](readme/ReadMe.de.md) · [Português (Brasil)](readme/ReadMe.pt-BR.md)');
    assert.equal(languageLine('de', ['en', 'de', 'pt-BR']), '[English](../ReadMe.md) · **Deutsch** · [Português (Brasil)](ReadMe.pt-BR.md)');
});

test('links are moved into readme/, except outside the repository, anchors and code; the tour becomes the language\'s own', () => {
    assert.equal(rewriteLinks('[a](docs/x.md#y) [b](https://x.org) [c](#top) `[d](e.md)` <img src="assets/ForReadme/konjugateTour.webp" srcset="assets/ForReadme/konjugateTour.png">', 'fr'),
        '[a](../docs/x.md#y) [b](https://x.org) [c](#top) `[d](e.md)` <img src="../assets/ForReadme/konjugateTour.fr.webp" srcset="../assets/ForReadme/konjugateTour.fr.png">');
    assert.equal(rewriteLinks('```bash\nsee [a](b)\n```', 'de'), '```bash\nsee [a](b)\n```');
});

test('the English is split at its "## " headings, a translation at its section markers', () => {
    const english = englishSections('<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->\n\n**English** · [Deutsch](readme/ReadMe.de.md)\n\n# K\n\nHello.\n\n## How it works\n\nLike so.\n\n### macOS\n\nThis.\n\n## Papers, rebuilt\n\nThese.\n');
    assert.deepEqual(english.map((section) => section.id), ['intro', 'how-it-works', 'papers-rebuilt']);
    assert.equal(english[0].text, '# K\n\nHello.');
    assert.match(english[1].text, /### macOS/);
    const translated = translatedSections('<!-- Copyright © 2026 Zenin Easa Panthakkalakath -->\n\n<!-- section: intro -->\n# K\n\nHallo.\n\n<!-- section: how-it-works -->\n## So funktioniert es\n\nSo.\n');
    assert.deepEqual(translated, [{ id: 'intro', text: '# K\n\nHallo.' }, { id: 'how-it-works', text: '## So funktioniert es\n\nSo.' }]);
});

test('a translation behind the English says so in one line, linking to it, and shows a section it lacks in English', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-readme-'));
    try {
        const { languages } = JSON.parse(await read('src/locales/languages.json'));
        const paths = ['ReadMe.md', 'readme/translations', 'src/locales/languages.json', ...languages.filter(({ code }) => code !== 'en').map(({ code }) => `src/locales/${code}/app.json`)];
        for (const path of paths) await cp(join(rootDirectory, path), join(root, path), { recursive: true });
        // A section changed and one added in English since de was drafted.
        const english = (await read('ReadMe.md')).replace('## Citing Konjugate\n\n', '## Citing Konjugate\n\nA sentence added.\n\n') + '\n## Something new\n\nOnly in English, see [the docs](docs/index.md).\n';
        await writeFile(join(root, 'ReadMe.md'), english);
        const state = await readmeState(root);
        const de = state.translations.find((translation) => translation.code === 'de');
        assert.deepEqual(de.behind, ['citing-konjugate', 'something-new']);
        const page = translatedReadme(state, de);
        const notice = page.split('\n').filter((line) => line.startsWith('> '));
        assert.equal(notice.length, 1);
        assert.match(notice[0], /\]\(\.\.\/ReadMe\.md\)/);
        assert.match(page, /## Something new\n\nOnly in English, see \[the docs\]\(\.\.\/docs\/index\.md\)\./);
        assert.match(page, /<sub>ungeprüft<\/sub>/);
        // Up to date again, the notice goes.
        const drafted = { ...de.drafted };
        const current = englishSections(english);
        const { fingerprint } = await import('../scripts/readmeTranslations.mjs');
        for (const section of current) drafted[section.id] = fingerprint(section.text);
        await writeFile(join(root, 'readme/translations/de.json'), JSON.stringify({ ...de.data, drafted }));
        const after = await readmeState(root);
        const upToDate = after.translations.find((translation) => translation.code === 'de');
        assert.deepEqual(upToDate.behind, ['something-new'], 'A section the translation lacks stays behind until it is translated.');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

test('a version bump whose timings stand names the new version in the speed table, in every language, keeping each translation as current as it was', async () => {
    const root = await mkdtemp(join(tmpdir(), 'konjugate-readme-'));
    try {
        const { languages } = JSON.parse(await read('src/locales/languages.json'));
        const codes = languages.filter(({ code }) => code !== 'en').map(({ code }) => code);
        const paths = ['ReadMe.md', 'readme', 'src/locales/languages.json', ...codes.map((code) => `src/locales/${code}/app.json`)];
        for (const path of paths) await cp(join(rootDirectory, path), join(root, path), { recursive: true });
        // French already behind the English in that section: it stays behind.
        const frData = join(root, 'readme/translations/fr.json');
        const fr = JSON.parse(await readFile(frData, 'utf8'));
        await writeFile(frData, JSON.stringify({ ...fr, drafted: { ...fr.drafted, [speedSection]: 'stale' } }, null, 4));
        const changed = await stampReadmeVersion('9.9.9', root);
        assert.ok(changed.includes('ReadMe.md') && changed.includes('readme/ReadMe.de.md'), JSON.stringify(changed));
        for (const path of ['ReadMe.md', ...codes.map((code) => `readme/translations/${code}.md`)]) {
            const footnote = (await readFile(join(root, path), 'utf8')).split('\n').find((line) => line.startsWith('<sub>') && /\bKonjugate \d+\.\d+\.\d+/.test(line));
            assert.match(footnote, /\bKonjugate 9\.9\.9\b/, path);
        }
        const state = await readmeState(root);
        assert.deepEqual(state.translations.filter((translation) => translation.behind.includes(speedSection)).map((translation) => translation.code), ['fr']);
        assert.deepEqual((await checkReadmes(root)).problems, []);
        // Done twice, nothing more changes.
        assert.deepEqual(await stampReadmeVersion('9.9.9', root), []);
        // A footnote naming no version is left alone.
        await writeFile(join(root, 'ReadMe.md'), (await readFile(join(root, 'ReadMe.md'), 'utf8')).replace('Konjugate 9.9.9', 'Konjugate'));
        assert.equal(await stampReadmeVersion('9.9.10', root), null);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});

