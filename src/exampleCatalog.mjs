/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Shared between src/main.mjs (the desktop projectListExamples/openExampleGuide handlers) and
// scripts/buildWebShell.mjs (which generates examples/webManifest.json at build time) -- both
// run under Node (the build script is Node tooling, not browser code), so this needs no
// browser-portability treatment. It exists purely to stop the two from silently drifting: they
// were hand-copied from each other once already, while building the web edition.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { guideFileNames } from './exampleGuide/guideLanguage.mjs';
import { languages, sourceLanguage } from './i18n.mjs';
import { exampleCollections } from './exampleLink.mjs';

// The collections (examples/papers/, ...) are named in src/exampleLink.mjs, which a link's check shares with the browser.
export { exampleCollections };

// The bundled examples' ids: examples/*.kjt, then each collection's own .kjt files.
export async function listExampleFiles(examplesDirectory) {
    const files = (await readdir(examplesDirectory)).filter((name) => name.endsWith('.kjt')).sort();
    for (const collection of exampleCollections) {
        const names = await readdir(join(examplesDirectory, collection)).catch(() => []);
        files.push(...names.filter((name) => name.endsWith('.kjt')).sort().map((name) => `${collection}/${name}`));
    }
    return files;
}

export function exampleIdFromFileName(fileName) {
    return fileName.replace(/\.kjt$/, '');
}

export function exampleLabel(fileName) {
    const stem = exampleIdFromFileName(fileName).split('/').at(-1);
    return `${stem.charAt(0).toUpperCase()}${stem.slice(1)}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

// The guide's own "## Overview" paragraph doubles as the explorer card's description, rather
// than duplicating it by hand in the manifest -- every example guide already opens with exactly
// this structure (see docs/examples restructuring), so it stays in sync with the guide for free.
// In another language it is the first section of that language's guide ("## Überblick"), or the
// English one's where there is no translation.
export async function exampleDescription(examplesDirectory, stem, language = sourceLanguage) {
    const { markdown, translated } = await readExampleGuide(examplesDirectory, stem, language).catch(() => ({ markdown: '', translated: false }));
    const match = translated
        ? markdown.match(/(?:^|\n)## [^\r\n]+\r?\n\r?\n([\s\S]+?)(?=\r?\n##\s|\r?\n*$)/)
        : markdown.match(/## Overview\r?\n\r?\n([\s\S]+?)(?=\r?\n##\s|\r?\n*$)/);
    return match ? match[1].trim() : '';
}

// An example's guide in `language`: its translation beside it where there is one, else the English, which must exist.
// `translated` says which it is.
export async function readExampleGuide(examplesDirectory, stem, language = sourceLanguage) {
    const [wanted, english = null] = guideFileNames(stem, language);
    if (english) {
        const markdown = await readFile(join(examplesDirectory, wanted), 'utf8').catch(() => null);
        if (markdown !== null) return { markdown, translated: true };
    }
    return { markdown: await readFile(join(examplesDirectory, english ?? wanted), 'utf8'), translated: false };
}

// The description in each language with a translated guide, by its code ({ de: "…" }): what the web edition's manifest carries,
// since its page picks the language after the manifest was written.
export async function translatedExampleDescriptions(examplesDirectory, stem) {
    const translated = await Promise.all(languages.filter((language) => language.code !== sourceLanguage).map(async ({ code }) => {
        const exists = await readFile(join(examplesDirectory, `${stem}.${code}.md`), 'utf8').then(() => true, () => false);
        return exists ? [code, await exampleDescription(examplesDirectory, stem, code)] : null;
    }));
    return Object.fromEntries(translated.filter(Boolean));
}

// Everything about a catalog entry except thumbnailUrl, which desktop (a local file:// URL) and
// the web build (a plain relative path served alongside the .kjt) each construct differently.
export async function exampleCatalogEntry(examplesDirectory, fileName, manifest, language = sourceLanguage) {
    const stem = exampleIdFromFileName(fileName);
    return {
        id: fileName,
        label: exampleLabel(fileName),
        // A collection's example is saved under its own name (phantomTrafficJam.kjt), not its id's folder.
        suggestedFilename: fileName.split('/').at(-1),
        domains: manifest.get(stem)?.domains ?? [],
        topics: manifest.get(stem)?.topics ?? [],
        // Ids it was published under before a rename, so a link to one still finds it (src/exampleLink.mjs).
        ...(manifest.get(stem)?.formerIds?.length ? { formerIds: manifest.get(stem).formerIds } : {}),
        // What only the desktop app does that the model cannot show (src/exampleNeeds.mjs): "needs": ["assistant"] in the manifest.
        ...(manifest.get(stem)?.needs?.length ? { needs: manifest.get(stem).needs } : {}),
        description: await exampleDescription(examplesDirectory, stem, language)
    };
}
