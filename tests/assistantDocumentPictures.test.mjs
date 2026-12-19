/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents the assistant reads, stage 2 (docs/proposals/assistantDocuments.md): pages without text sent as pictures to a model that
// reads them and skipped, with the person told, for one that does not; photos and scans pointed to as documents of one page; a value
// read from a picture kept only once the person has checked it on the page.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createRemoteAIProviders, withPictures } from '../src/aiRemoteProviders.mjs';
import { createAIProviderRegistry } from '../src/aiProviderRegistry.mjs';
import { isPictureDocument } from '../src/assistantDocumentList.mjs';
import { maximumPictures, modelReadsImagesByName, pictureCaption, picturesText, validatePictures } from '../src/assistantImageInput.mjs';
import { applyAssistantProposal } from '../src/assistantOperations.mjs';
import { assistantRulesText } from '../src/assistantCoverage.mjs';
import { checkCitation, findQuoteAgain } from '../src/documentCitations.mjs';
import { describeDocument, documentBytesOf } from '../src/documentLinks.mjs';
import { documentPages, documentPictureBudget, isPicturePage, pagesAskedFor } from '../src/documentSearch.mjs';
import { createDocumentTextCache, documentExtensions, documentKind, pictureMediaType } from '../src/documentText.mjs';

// The smallest PNG there is: one white pixel.
const onePixelPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64');
const scanned = { pages: ['', 'Rated power  0.55  kW\nSpeed  2900  rpm  at  50 Hz'] };
const picture = { mediaType: 'image/jpeg', data: 'AAAA', document: 2, page: 1, name: 'motor-nameplate.jpg' };

test('a photo or a scan saved as a picture is a document of one page, checked to be the picture its name says', async () => {
    assert.deepEqual(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].every((kind) => documentExtensions.includes(kind)), true);
    assert.equal(documentKind('Nameplate.JPG'), 'picture');
    assert.equal(documentKind('datasheet.pdf'), 'pdf');
    assert.equal(documentKind('drawing.dwg'), null);
    assert.equal(pictureMediaType('a.png'), 'image/png');
    assert.equal(isPictureDocument({ name: 'motor.jpeg' }), true);
    assert.equal(isPictureDocument({ name: 'motor.pdf' }), false);
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-pictures-'));
    try {
        const cache = createDocumentTextCache({ directory: join(directory, 'cache') });
        const photo = join(directory, 'motor-nameplate.png');
        await writeFile(photo, onePixelPng);
        const described = await describeDocument(photo, { cache });
        assert.equal(described.pages, 1);
        assert.equal(described.picture, true);
        assert.deepEqual(described.firstLines, []);
        // Nothing of a picture is kept in the text cache.
        assert.deepEqual(await cache.usage(), { documents: 0, bytes: 0 });
        const bytes = await documentBytesOf({ link: { path: photo } });
        assert.equal(bytes.kind, 'picture');
        assert.equal(bytes.bytes.length, onePixelPng.length);
        // A file named as a picture that is not one, and a picture in a format that cannot be sent, are refused with the reason.
        const fake = join(directory, 'not-really.png');
        await writeFile(fake, 'hello');
        await assert.rejects(describeDocument(fake, { cache }), (error) => error.key === 'documents.error.notPicture');
        const heic = join(directory, 'phone-photo.HEIC');
        await writeFile(heic, 'x');
        await assert.rejects(describeDocument(heic, { cache }), (error) => error.key === 'documents.error.pictureFormat');
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a page without text is a picture page: an empty page or one with a page number at most', () => {
    assert.equal(isPicturePage(''), true);
    assert.equal(isPicturePage('  3  '), true);
    assert.equal(isPicturePage('Page 3 of 10'), true);
    assert.equal(isPicturePage('Rated power 0.55 kW'), false);
});

test('pages without text go as pictures, within the count, or are marked skipped for a model that does not read pictures', () => {
    const documents = [{ id: 1, name: 'pump-datasheet.pdf' }, { id: 2, name: 'motor-nameplate.jpg' }, { id: 3, name: 'exchanger-drawing.pdf' }];
    const texts = new Map([[1, { pages: ['P-101 pump datasheet, rev C', 'Rated flow 2.5 m³/h'] }], [2, { pages: [''] }], [3, { pages: ['E-201 drawing list, sheet 1', '', ''] }]]);
    // The named document's pages without text, as pictures, after its text pages.
    const named = documentPages({ documents, texts, request: 'take the area from the exchanger drawing', pictures: 6 });
    assert.deepEqual(named.filter((page) => page.picture), [{ document: 3, page: 2, picture: true }, { document: 3, page: 3, picture: true }]);
    assert.ok(named.every((page) => page.document === 3));
    // Within the count.
    assert.equal(documentPages({ documents, texts, request: 'the exchanger drawing', pictures: 1 }).filter((page) => page.picture).length, 1);
    // A model that does not read pictures: the same pages, skipped, so the person is told.
    assert.deepEqual(documentPages({ documents, texts, request: 'the exchanger drawing', pictures: 0 }).filter((page) => !page.text), [{ document: 3, page: 2, skipped: true }, { document: 3, page: 3, skipped: true }]);
    // Nothing named and nothing matched: the documents that are all pictures (the photo); a text page that matches sends no picture.
    assert.deepEqual(documentPages({ documents, texts, request: 'set the motor speed', pictures: 6 }), [{ document: 2, page: 1, picture: true }]);
    assert.ok(!documentPages({ documents, texts, request: 'set the rated flow', pictures: 6 }).some((page) => page.picture));
    // Asked for by number: a picture page goes as a picture, not again once sent, and not of a document that may not be sent.
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 3, page: 2 }], documents, texts, pictures: 2 }), [{ document: 3, page: 2, picture: true }]);
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 3, page: 2 }], documents, texts, sent: [{ document: 3, page: 2, picture: 1 }], pictures: 2 }), []);
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 3, page: 2 }], documents, texts, pictures: 0 }), [{ document: 3, page: 2, skipped: true }]);
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 3, page: 2 }], documents: documents.filter((item) => item.id !== 3), texts, pictures: 2 }), []);
    // A page skipped before may be sent when asked for again (the model changed).
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 3, page: 2 }], documents, texts, sent: [{ document: 3, page: 2, skipped: true }], pictures: 2 }), [{ document: 3, page: 2, picture: true }]);
    assert.ok(documentPictureBudget.local < documentPictureBudget.hosted && documentPictureBudget.hosted <= maximumPictures);
});

test('a quote on a page without text is read from its picture: it holds the value or not, and only the person can check the words', () => {
    const check = (source, value, unit) => checkCitation({ source, value, unit }, scanned);
    assert.deepEqual(check({ page: 1, quote: 'P 2.2 kW' }, 2.2, 'kW'), { status: 'onPicture' });
    assert.deepEqual(check({ page: 1, quote: 'P 2.2 kW' }, 3, 'kW'), { status: 'valueNotInQuote' });
    // Words that are on a page with text are told to be there, not taken as read from the picture.
    assert.deepEqual(check({ page: 1, quote: 'Rated power 0.55 kW' }, 0.55, 'kW'), { status: 'wrongPage', foundOnPage: 2 });
    assert.deepEqual(check({ page: 2, quote: 'Rated power 0.75 kW' }, 0.75, 'kW'), { status: 'notInDocument' });
    // Check again: a quote read from a picture whose page still has none is the person's to check; one whose page now has text is looked for.
    assert.deepEqual(findQuoteAgain({ page: 1, quote: 'P 2.2 kW', onPicture: true }, scanned), { status: 'picture', page: 1 });
    assert.equal(findQuoteAgain({ page: 1, quote: 'P 2.2 kW', onPicture: true }, { pages: ['Motor nameplate P 2.2 kW, 400 V'] }).status, 'same');
    assert.notEqual(findQuoteAgain({ page: 1, quote: 'P 2.2 kW' }, scanned).status, 'picture', 'only a source read from a picture');
});

// A motor and its nameplate photo (document 2), as the applier's options give them.
function motorModel() {
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [],
        documents: [{ id: 2, name: 'motor-nameplate.jpg', link: { path: '/documents/motor-nameplate.jpg', relativePath: 'motor-nameplate.jpg' }, sha256: 'b'.repeat(64), size: 2000, pages: 1, sendTo: 'hosted' }],
        nodes: [
            { id: 1, name: 'Motor', position: [0, 0, 0], states: [{ id: 2, name: 'Speed', symbol: 'speed', initialValue: 0, unit: 'rpm' }], sourceTerms: [], numerics: { substepsPerGlobalStep: 1 }, appearance: { shape: 'box', color: '#336699' } },
            { id: 3, name: 'Load', position: [2, 0, 0], states: [{ id: 4, name: 'Torque', symbol: 'torque', initialValue: 0, unit: 'N*m' }], sourceTerms: [], numerics: { substepsPerGlobalStep: 1 }, appearance: { shape: 'box', color: '#336699' } }
        ],
        edges: [{ id: 5, name: 'Shaft', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 }, directionality: 'directed', parameters: [{ id: 6, name: 'Rated power', symbol: 'power', value: 1, unit: 'kW', mode: 'constant' }], equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 4 }, bindings: [], mathJson: null } }],
        sharedParameters: []
    };
}
const nameplate = { pages: [''] };
const prepare = (operations, more = {}) => {
    let next = 100;
    return applyAssistantProposal(motorModel(), { responseKind: 'proposal', proposalVersion: 1, summary: '', assumptions: [], operations }, { idFactory: () => next++, documents: motorModel().documents, documentText: new Map([[2, nameplate]]), ...more });
};
const power = (document) => document.edges[0].parameters[0];

test('a changed value read from a picture is held back until the person checks it on the page, then kept with its source', () => {
    const operations = [{ kind: 'updateParameter', parameterRef: 6, value: 2.2, source: { document: 2, page: 1, quote: 'P 2.2 kW' } }];
    const held = prepare(operations);
    assert.equal(power(held.document).value, 1, 'held back');
    assert.equal(held.changes[0].citation.status, 'onPicture');
    assert.equal(held.changes[0].citation.chosen, false);
    const checked = prepare(operations, { acceptUncited: [0] });
    assert.equal(power(checked.document).value, 2.2);
    assert.deepEqual(power(checked.document).source, { documentId: 2, page: 1, quote: 'P 2.2 kW', onPicture: true });
    assert.equal(checked.changes[0].citation.chosen, true);
    // A model that reads no pictures was sent none: its quote on a page without text is not in the document, and cannot be accepted as read.
    const blind = prepare(operations, { acceptUncited: [0], picturesRead: false });
    assert.equal(blind.changes[0].citation.status, 'notInDocument');
    assert.equal(power(blind.document).source, undefined);
    // For an eval or an agent: every quote read from a picture accepted.
    assert.equal(power(prepare(operations, { acceptPictures: true }).document).source.onPicture, true);
});

test('a new value read from a picture is added, with its source only once checked; the model is told a value was read from one', () => {
    const operations = [{ kind: 'addState', nodeRef: 1, name: 'Rated speed', symbol: 'ratedSpeed', initialValue: 1450, unit: 'rpm', source: { document: 2, page: 1, quote: 'n 1450 min-1' } }];
    const added = prepare(operations);
    const state = added.document.nodes[0].states.find((item) => item.symbol === 'ratedSpeed');
    assert.equal(state.initialValue, 1450);
    assert.equal(state.source, undefined);
    assert.equal(added.changes[0].citation.adding, true);
    const checked = prepare(operations, { acceptUncited: [0] });
    assert.equal(checked.document.nodes[0].states.find((item) => item.symbol === 'ratedSpeed').source.onPicture, true);
});

test('the rules tell the model how pictures come and what a skipped page means', () => {
    const rules = assistantRulesText({ audience: 'panel', local: false });
    assert.match(rules, /"picture": n/);
    assert.match(rules, /"skipped": true/);
    assert.match(rules, /pagesWithoutText/);
});

test('pictures from the window are checked: at most eight, JPEG or PNG, base64, each with its document and page', () => {
    assert.deepEqual(validatePictures(undefined), []);
    assert.deepEqual(validatePictures([picture]), [picture]);
    for (const bad of [[{ ...picture, mediaType: 'image/svg+xml' }], [{ ...picture, data: 'not base64!' }], [{ ...picture, page: 0 }], [{ ...picture, document: 'x' }], Array.from({ length: maximumPictures + 1 }, () => picture), 'x']) {
        assert.throws(() => validatePictures(bad), JSON.stringify(bad).slice(0, 80));
    }
    assert.equal(pictureCaption(picture, 0), 'Picture 1: page 1 of document 2 (motor-nameplate.jpg).');
    assert.match(picturesText([picture]), /Picture 1: page 1 of document 2/);
    assert.equal(picturesText([]), '');
});

test('a model that reads pictures, by its name, for a provider that cannot say', () => {
    for (const model of ['llava:13b', 'qwen2.5vl:7b', 'gemma3:12b', 'llama3.2-vision', 'gpt-4o', 'anthropic/claude-sonnet-4.5', 'mistral-small-3.1-24b']) assert.equal(modelReadsImagesByName(model), true, model);
    for (const model of ['', 'llama3.1:8b', 'qwen2.5-coder:7b', 'nomic-embed-text', 'deepseek-r1:8b', 'phi3:mini', 'gemma3:1b', 'gemma3:270m', 'foo4bar', 'neo4j-llm']) assert.equal(modelReadsImagesByName(model), false, model);
    for (const model of ['o4-mini', 'openai/o3', 'qwen/qwen2.5-vl-72b-instruct']) assert.equal(modelReadsImagesByName(model), true, model);
});

const schema = { type: 'object' };
const proposal = { responseKind: 'proposal', proposalVersion: 1, summary: '', assumptions: [], operations: [] };
const jsonResponse = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
const providerOf = (id, fetchImpl) => createRemoteAIProviders({ operationSchema: schema, fetchImpl }).find((item) => item.id === id);
const input = (id, more = {}) => ({ configuration: { provider: id, endpoint: '', model: 'test-model' }, credential: 'secret', context: { nodes: [], edges: [] }, request: 'Take the power from the nameplate', ...more });

test('each provider sends the pictures after the words, each captioned, in its own shape; without pictures, as before', async () => {
    assert.equal(withPictures.chat('words', []), 'words');
    assert.deepEqual(withPictures.chat('words', [picture]), [{ type: 'text', text: 'words' }, { type: 'text', text: pictureCaption(picture, 0) }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }]);
    assert.deepEqual(withPictures.responses('words', [picture]).at(-1), { type: 'input_image', image_url: 'data:image/jpeg;base64,AAAA' });
    assert.deepEqual(withPictures.anthropic('words', [picture]).at(-1), { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' } });
    assert.deepEqual(withPictures.gemini([picture]), [{ text: pictureCaption(picture, 0) }, { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } }]);
    const bodies = [];
    const chat = providerOf('openAi', async (url, options) => { bodies.push(JSON.parse(options.body)); return jsonResponse({ choices: [{ message: { content: JSON.stringify(proposal) } }] }); });
    await chat.generateProposal(input('openAi', { pictures: [picture] }));
    assert.equal(bodies.at(-1).messages.at(-1).content[2].image_url.url, 'data:image/jpeg;base64,AAAA');
    await chat.generateProposal(input('openAi'));
    assert.equal(typeof bodies.at(-1).messages.at(-1).content, 'string');
    const ollama = providerOf('ollama', async (url, options) => { bodies.push(JSON.parse(options.body)); return jsonResponse({ message: { content: JSON.stringify(proposal) }, done: true }); });
    await ollama.generateProposal(input('ollama', { pictures: [picture] }));
    assert.deepEqual(bodies.at(-1).messages.at(-1).images, ['AAAA']);
    assert.match(bodies.at(-1).messages.at(-1).content, /Picture 1: page 1 of document 2/);
    const gemini = providerOf('gemini', async (url, options) => { bodies.push(JSON.parse(options.body)); return jsonResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(proposal) }] } }] }); });
    await gemini.generateProposal(input('gemini', { pictures: [picture] }));
    assert.deepEqual(bodies.at(-1).contents[0].parts.at(-1), { inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } });
});

test('whether a model reads pictures: as Ollama and OpenRouter say of it, by name for the rest, yes for the hosted families', async () => {
    const shown = (capabilities) => providerOf('ollama', async (url) => {
        assert.match(url, /\/api\/show$/);
        return capabilities === 'fails' ? new Response('no', { status: 500 }) : jsonResponse(capabilities ? { capabilities } : {});
    });
    assert.equal(await shown(['completion', 'vision']).readsImages(input('ollama')), true);
    assert.equal(await shown(['completion']).readsImages(input('ollama', { configuration: { provider: 'ollama', model: 'llava' } })), false, 'Ollama\'s word over the name');
    assert.equal(await shown(null).readsImages(input('ollama', { configuration: { provider: 'ollama', model: 'llava' } })), true, 'an older Ollama: by name');
    assert.equal(await shown('fails').readsImages(input('ollama')), false);
    const router = (models) => providerOf('openRouter', async () => jsonResponse({ data: models }));
    assert.equal(await router([{ id: 'test-model', architecture: { input_modalities: ['text', 'image'] } }]).readsImages(input('openRouter')), true);
    assert.equal(await router([{ id: 'test-model', architecture: { input_modalities: ['text'] } }]).readsImages(input('openRouter')), false);
    assert.equal(await providerOf('nvidia', async () => jsonResponse({})).readsImages(input('nvidia', { configuration: { provider: 'nvidia', model: 'meta/llama-4-scout' } })), true);
    for (const id of ['anthropic', 'gemini', 'chatGpt']) assert.equal(await providerOf(id, async () => jsonResponse({})).readsImages(input(id)), true, id);
});

test('the registry asks the provider, says no where it cannot say or fails, and sends the pictures with every attempt', async () => {
    const seen = [];
    const registry = createAIProviderRegistry([
        { id: 'sees', name: 'Sees', readsImages: async () => true, generateProposal: async (request) => { seen.push(request.pictures); return seen.length === 1 ? { bad: true } : proposal; } },
        { id: 'blind', name: 'Blind', generateProposal: async () => proposal },
        { id: 'broken', name: 'Broken', readsImages: async () => { throw new Error('offline'); }, generateProposal: async () => proposal }
    ]);
    assert.equal(await registry.readsImages({ configuration: { provider: 'sees' } }), true);
    assert.equal(await registry.readsImages({ configuration: { provider: 'blind' } }), false);
    assert.equal(await registry.readsImages({ configuration: { provider: 'broken' } }), false);
    assert.equal(await registry.readsImages({ configuration: { provider: 'missing' } }), false);
    await registry.generate({ configuration: { provider: 'sees', model: 'x' }, context: { nodes: [], edges: [] }, request: 'x', pictures: [picture] }).catch(() => null);
    assert.ok(seen.length >= 1 && seen.every((sent) => sent?.[0] === picture), 'each attempt is sent the pictures');
});
