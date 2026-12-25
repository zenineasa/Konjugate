/* Copyright © 2026 Zenin Easa Panthakkalakath */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { listExampleFiles } from '../src/exampleCatalog.mjs';
import {
    downloadPageUrl, exampleAppLinkUrl, exampleFileFromLinkValue, exampleLinkFromSearch, exampleLinkPatternSource, exampleLinkUrl, linkValueForExample,
    OPEN_LINKS_IN_KEY, parseAppLink, resolveLinkedExample
} from '../src/exampleLink.mjs';
import { exampleLinkReport } from '../scripts/exampleLink.mjs';
import { webEditionOpenPage } from '../scripts/webEditionMetadata.mjs';

const examplesDirectory = new URL('../examples/', import.meta.url).pathname;

test('a link names a bundled example by its id, and nothing else', () => {
    assert.equal(exampleFileFromLinkValue('heatedWaterTank'), 'heatedWaterTank.kjt');
    assert.equal(exampleFileFromLinkValue('papers/braessPowerGrid'), 'papers/braessPowerGrid.kjt');
    for (const refused of [
        '', ' heatedWaterTank', 'heatedWaterTank ', 'heatedWaterTank.kjt', 'HeatedWaterTank', '1tank', 'heated-water-tank', 'heated_water',
        '../heatedWaterTank', 'papers/../heatedWaterTank', '..', '%2e%2e/secret', 'papers%2FbraessPowerGrid', 'papers\\braessPowerGrid',
        '/heatedWaterTank', 'papers/', 'papers/papers/x', 'dataSources/labVessel', 'pidController/HeatedRoom', 'fmi/x', 'C:/x', 'c:x',
        'https://evil.example/model', 'file:///etc/passwd', 'konjugate://open', `a${'b'.repeat(64)}`, null, undefined, 42
    ]) assert.equal(exampleFileFromLinkValue(refused), null, `"${refused}" was accepted.`);
    assert.equal(exampleFileFromLinkValue(`a${'b'.repeat(63)}`), `a${'b'.repeat(63)}.kjt`);
});

test('the query is decoded once: an encoded path stays text the pattern refuses', () => {
    assert.deepEqual(exampleLinkFromSearch('?example=papers/braessPowerGrid'), { value: 'papers/braessPowerGrid', fileId: 'papers/braessPowerGrid.kjt' });
    assert.deepEqual(exampleLinkFromSearch('?example=papers%2FbraessPowerGrid&lang=de'), { value: 'papers/braessPowerGrid', fileId: 'papers/braessPowerGrid.kjt' });
    assert.equal(exampleLinkFromSearch('?example=%252e%252e%252Fx').fileId, null);
    assert.equal(exampleLinkFromSearch('?example=..%2Fsecret').fileId, null);
    assert.equal(exampleLinkFromSearch('?lang=de'), null);
    assert.equal(exampleLinkFromSearch(''), null);
    assert.equal(exampleLinkFromSearch('?example=').fileId, null);
    // Two example parameters are refused, not resolved either way.
    assert.deepEqual(exampleLinkFromSearch('?example=heatedWaterTank&example=springMassDamper'), { value: 'heatedWaterTank', fileId: null });
});

test('a link resolves only against the examples it is given, by id or by a former id', () => {
    const examples = [{ id: 'heatedWaterTank.kjt' }, { id: 'papers/braessPowerGrid.kjt', formerIds: ['papers/braessGrid'] }];
    assert.equal(resolveLinkedExample('heatedWaterTank.kjt', examples).id, 'heatedWaterTank.kjt');
    assert.equal(resolveLinkedExample('papers/braessGrid.kjt', examples).id, 'papers/braessPowerGrid.kjt');
    assert.equal(resolveLinkedExample('springMassDamper.kjt', examples), null);
    assert.equal(resolveLinkedExample(null, examples), null);
});

test('every bundled example can be linked to, and no id or former id names two examples', async () => {
    const files = await listExampleFiles(examplesDirectory);
    for (const file of files) assert.ok(linkValueForExample(file), `${file} cannot be named by a link.`);
    const manifest = JSON.parse(await readFile(new URL('manifest.json', `file://${examplesDirectory}`), 'utf8'));
    const seen = new Set();
    for (const entry of manifest.examples) {
        for (const id of [entry.id, ...(entry.formerIds ?? [])]) {
            assert.ok(!seen.has(id), `"${id}" names two examples in examples/manifest.json.`);
            assert.ok(exampleFileFromLinkValue(id), `"${id}" in examples/manifest.json cannot be named by a link.`);
            seen.add(id);
        }
    }
});

test('the links are written the way they are published', () => {
    assert.equal(exampleLinkUrl('papers/braessPowerGrid.kjt'), 'https://web.konjugate.com/open?example=papers/braessPowerGrid');
    assert.equal(exampleLinkUrl('heatedWaterTank', { language: 'de' }), 'https://web.konjugate.com/open?example=heatedWaterTank&lang=de');
    assert.equal(exampleAppLinkUrl('papers/braessPowerGrid.kjt'), 'konjugate://open?example=papers/braessPowerGrid');
    assert.throws(() => exampleLinkUrl('dataSources/labVessel.kjt'));
    assert.throws(() => exampleAppLinkUrl('../x'));
});

test('Get Konjugate goes to the website\'s download section in a language the website has', () => {
    assert.equal(downloadPageUrl('en'), 'https://www.konjugate.com/#download');
    assert.equal(downloadPageUrl('de'), 'https://www.konjugate.com/?hl=de#download');
    assert.equal(downloadPageUrl('zh-Hans'), 'https://www.konjugate.com/?hl=zh-CN#download');
    assert.equal(downloadPageUrl('x-dot'), 'https://www.konjugate.com/#download');
    assert.equal(downloadPageUrl(undefined), 'https://www.konjugate.com/#download');
});

test('the /open page forwards its query to the application and is not indexed', () => {
    const page = webEditionOpenPage();
    assert.match(page, /const target = "renderer\/index\.html";/);
    assert.match(page, /location\.replace\(target \+ location\.search \+ location\.hash\)/);
    assert.match(page, /<meta name="robots" content="noindex, follow">/);
    assert.match(page, /<a href="https:\/\/www\.konjugate\.com\/#download">/);
    assert.match(webEditionOpenPage({ target: '../renderer/index.html' }), /const target = "\.\.\/renderer\/index\.html";/);
});

test('the helper prints the link and its two snippets, and refuses what cannot be linked', () => {
    const local = [{ id: 'heatedWaterTank.kjt' }, { id: 'papers/braessPowerGrid.kjt' }];
    const report = exampleLinkReport('papers/braessPowerGrid', { local });
    assert.match(report, /^https:\/\/web\.konjugate\.com\/open\?example=papers\/braessPowerGrid$/m);
    assert.match(report, /<a class="btn-primary" href="https:\/\/web\.konjugate\.com\/open\?example=papers\/braessPowerGrid" target="_blank" rel="noopener">Open this example<\/a>/);
    assert.match(report, /\[Open this example in your browser ›\]\(https:\/\/web\.konjugate\.com\/open\?example=papers\/braessPowerGrid\)/);
    assert.match(exampleLinkReport('heatedWaterTank.kjt', { local }), /example=heatedWaterTank$/m);
    assert.throws(() => exampleLinkReport('../x', { local }), /not an example id/);
    assert.throws(() => exampleLinkReport('springMassDamper', { local }), /no bundled example/);
    assert.throws(() => exampleLinkReport('papers/braessPowerGrid', { local, published: [{ id: 'heatedWaterTank.kjt' }] }), /not in the published web edition/);
});

test('a konjugate:// address opens a bundled example, and anything else only brings the app to the front', () => {
    const open = { action: 'open', value: 'papers/braessPowerGrid', fileId: 'papers/braessPowerGrid.kjt' };
    assert.deepEqual(parseAppLink('konjugate://open?example=papers/braessPowerGrid'), open);
    assert.deepEqual(parseAppLink('konjugate://open/?example=papers/braessPowerGrid'), open);
    assert.deepEqual(parseAppLink('KONJUGATE://OPEN?example=papers%2FbraessPowerGrid&unknown=1'), open);
    assert.deepEqual(parseAppLink('konjugate://open?example=..%2Fsecret'), { action: 'open', value: '../secret', fileId: null });
    assert.deepEqual(parseAppLink('konjugate://open?example=a&example=b'), { action: 'open', value: 'a', fileId: null });
    assert.deepEqual(parseAppLink('konjugate://open'), { action: 'open', value: null, fileId: null });
    assert.deepEqual(parseAppLink('konjugate://run?example=heatedWaterTank'), { action: null, value: null, fileId: null });
    assert.deepEqual(parseAppLink('konjugate://open/elsewhere?example=heatedWaterTank'), { action: null, value: null, fileId: null });
    assert.deepEqual(parseAppLink('konjugate:%%%'), { action: null, value: null, fileId: null });
    for (const notOurs of ['https://web.konjugate.com/open?example=heatedWaterTank', 'file:///x.kjt', '/Users/me/x.kjt', '', null]) assert.equal(parseAppLink(notOurs), null);
});

test('the /open page tries the app only when this browser chose it, and only for a value a link may name', async () => {
    const { runInNewContext } = await import('node:vm');
    const messages = { en: { 'web.openPage.opening': 'Opening', 'web.openPage.here': 'Here', 'web.openPage.fromNowOn': 'From now on', 'web.openPage.get': 'Get' }, de: { 'web.openPage.opening': 'Öffnen' } };
    const page = webEditionOpenPage({ messages, pattern: exampleLinkPatternSource, choiceKey: OPEN_LINKS_IN_KEY });
    const script = page.match(/<script>([\s\S]*?)<\/script>/i)[1];
    const visit = (search, stored = {}) => {
        const visited = { replaced: null, href: null, shown: false, lang: null };
        const elements = new Map();
        const element = (id) => elements.get(id) ?? elements.set(id, { hidden: true, checked: false, dataset: {}, addEventListener() {} }).get(id);
        runInNewContext(script, {
            URLSearchParams, RegExp,
            localStorage: { getItem: (key) => stored[key] ?? null, removeItem() {} },
            navigator: { languages: ['de-DE'] },
            location: { search, hash: '', replace: (to) => { visited.replaced = to; }, set href(to) { visited.href = to; } },
            document: {
                readyState: 'complete', documentElement: { set lang(code) { visited.lang = code; } },
                querySelectorAll: () => [{ dataset: { words: 'web.openPage.opening' }, set textContent(text) { visited.heading = text; } }],
                getElementById: (id) => { if (id === 'appChoice') visited.shown = true; return element(id); }
            }
        });
        return visited;
    };
    assert.equal(visit('?example=heatedWaterTank').replaced, 'renderer/index.html?example=heatedWaterTank');
    const chosen = { [OPEN_LINKS_IN_KEY]: 'app' };
    const app = visit('?example=papers/braessPowerGrid', chosen);
    assert.equal(app.href, 'konjugate://open?example=papers/braessPowerGrid');
    assert.equal(app.replaced, null);
    assert.equal(app.shown, true);
    assert.equal(app.lang, 'de');
    assert.equal(app.heading, 'Öffnen');
    for (const search of ['?example=..%2Fx', '?example=a&example=b', '?lang=de', '?example=javascript:alert(1)']) {
        const visited = visit(search, chosen);
        assert.equal(visited.href, null, search);
        assert.equal(visited.replaced, `renderer/index.html${search}`, search);
    }
});
