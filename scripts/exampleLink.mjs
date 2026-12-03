/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The "Open this example" link for a bundled example, and the two ways to put it in a page (docs/proposals/openExampleLinks.md):
//
//     node scripts/exampleLink.mjs papers/braessPowerGrid
//     node scripts/exampleLink.mjs heatedWaterTank --offline
//
// The id is checked against the examples in this checkout and, unless --offline, against the published web edition's manifest: the
// web edition is published with each release, so a post may link only to an example a release already has.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { listExampleFiles } from '../src/exampleCatalog.mjs';
import { exampleFileFromLinkValue, exampleLinkUrl, resolveLinkedExample } from '../src/exampleLink.mjs';

const publishedManifestUrl = 'https://web.konjugate.com/examples/webManifest.json';

// What to print for `value` (an id as the manifest writes it, a trailing .kjt allowed), given the examples here and those published
// (null when not asked). Throws with a sentence when the id cannot be linked.
export function exampleLinkReport(value, { local, published = null }) {
    const fileId = exampleFileFromLinkValue(String(value ?? '').replace(/\.kjt$/, ''));
    if (!fileId) throw new Error(`"${value}" is not an example id a link can name (like heatedWaterTank or papers/braessPowerGrid).`);
    const example = resolveLinkedExample(fileId, local);
    if (!example) throw new Error(`There is no bundled example "${value}".`);
    if (published && !resolveLinkedExample(example.id, published)) {
        throw new Error(`"${value}" is not in the published web edition yet: link to it once a release with it is out.`);
    }
    const url = exampleLinkUrl(example.id);
    return [
        url,
        '',
        'In a blog post (HTML):',
        `<a class="btn-primary" href="${url}" target="_blank" rel="noopener">Open this example</a>`,
        '',
        'In the docs (Markdown):',
        `[Open this example in your browser ›](${url})`
    ].join('\n');
}

async function localExamples(root) {
    const examplesDirectory = join(root, 'examples');
    const manifest = new Map(JSON.parse(await readFile(join(examplesDirectory, 'manifest.json'), 'utf8')).examples.map((entry) => [entry.id, entry]));
    return (await listExampleFiles(examplesDirectory)).map((id) => ({ id, formerIds: manifest.get(id.replace(/\.kjt$/, ''))?.formerIds ?? [] }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const args = process.argv.slice(2);
    const offline = args.includes('--offline');
    const [value] = args.filter((arg) => !arg.startsWith('--'));
    if (!value) {
        console.error('Usage: node scripts/exampleLink.mjs <example id> [--offline]');
        process.exit(2);
    }
    try {
        const local = await localExamples(join(import.meta.dirname, '..'));
        let published = null;
        if (!offline) {
            const response = await fetch(publishedManifestUrl);
            if (!response.ok) throw new Error(`The published manifest could not be read (${response.status}); add --offline to skip that check.`);
            published = await response.json();
        }
        console.log(exampleLinkReport(value, { local, published }));
    } catch (error) {
        console.error(error.message);
        process.exit(1);
    }
}
