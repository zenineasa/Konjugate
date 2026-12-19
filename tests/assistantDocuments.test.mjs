/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents the assistant reads (docs/proposals/assistantDocuments.md, stage 1): a PDF's text with its pages, the pages a request sends, a
// value's source checked against the document and kept on the value, the documents linked where they are, where each may be sent, and a
// project with sources saved, opened and saved again unchanged, with no page of any document in it.

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { citedValues, documentEntry, documentsSendable, markSourcesChangedByHand, nextDocumentId, normalizeDocuments, sameDocument, sourceChangedByHand } from '../src/assistantDocumentList.mjs';
import { applyAssistantProposal, summarizeDocumentForAssistant, validateAssistantPagesRequest } from '../src/assistantOperations.mjs';
import { checkCitation, citationText, findQuoteAgain, quoteHolds } from '../src/documentCitations.mjs';
import { copyDocumentsInto, describeDocument, documentLink, documentStatus, resolveDocument } from '../src/documentLinks.mjs';
import { documentPageBudget, documentPages, documentsNamed, modelQuantityWords, pagesAskedFor } from '../src/documentSearch.mjs';
import { createDocumentTextCache, firstLines, readPdfText } from '../src/documentText.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { simplePdf } from './fixtures/simplePdf.mjs';

const datasheetPages = [
    ['P-101 CENTRIFUGAL PUMP', 'Datasheet, revision C'],
    ['OPERATING CONDITIONS', ['Quantity', 'Value', 'Unit'], ['Rated flow', '2.5', 'm³/h'], ['Suction tank pressure', '1.2', 'bar'], ['NPSH required', '3.1', 'm']],
    ['MOTOR', ['Rated power', '0.55', 'kW'], ['Speed', '2900', 'rpm']]
];
const datasheet = { pages: ['P-101 CENTRIFUGAL PUMP\nDatasheet, revision C', 'OPERATING CONDITIONS\nRated flow  2.5  m³/h\nSuction tank pressure  1.2  bar\nNPSH required  3.1  m', 'MOTOR\nRated power  0.55  kW\nSpeed  2900  rpm'] };

test('a PDF is read page by page, a table row as one line', async () => {
    const { pages, title } = await readPdfText(simplePdf(datasheetPages, { title: 'P-101 datasheet' }));
    assert.equal(pages.length, 3);
    assert.equal(title, 'P-101 datasheet');
    assert.match(pages[1], /^Suction tank pressure {2}1\.2 {2}bar$/m);
    assert.match(pages[1], /^Rated flow {2}2\.5 {2}m³\/h$/m);
    assert.deepEqual(firstLines(pages, 2), ['P-101 CENTRIFUGAL PUMP', 'Datasheet, revision C']);
    await assert.rejects(readPdfText(new TextEncoder().encode('not a pdf')), (error) => error.key === 'documents.error.notReadable');
});

test('the text cache keeps a document read once, and Clear empties it', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'konjugate-documents-cache-'));
    try {
        const cache = createDocumentTextCache({ directory });
        const bytes = simplePdf(datasheetPages);
        const first = await cache.read({ bytes });
        assert.equal(first.pages.length, 3);
        assert.deepEqual(await cache.usage(), { documents: 1, bytes: (await readFile(join(directory, `${first.sha256}.json`))).length });
        // Kept: read again from the cache, not the PDF (which is here not given again in full).
        assert.deepEqual((await cache.read({ bytes: new Uint8Array(0), sha256: first.sha256 })).pages, first.pages);
        // A confidential project's document is kept in memory only.
        const other = simplePdf([['Another document']]);
        await cache.read({ bytes: other, keep: false });
        assert.equal((await cache.usage()).documents, 1);
        await cache.clear();
        assert.deepEqual(await cache.usage(), { documents: 0, bytes: 0 });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('a quote holds when it is on its page and gives the value, in its unit or converted', () => {
    const check = (source, value, unit) => checkCitation({ source, value, unit }, datasheet);
    assert.deepEqual(check({ page: 2, quote: 'Rated flow 2.5 m³/h' }, 2.5, 'm³/h'), { status: 'found' });
    assert.deepEqual(check({ page: 2, quote: 'Suction tank pressure 1.2 bar' }, 120000, 'Pa'), { status: 'found', from: { value: 1.2, unit: 'bar' } });
    assert.deepEqual(check({ page: 3, quote: 'Rated flow 2.5 m³/h' }, 2.5, 'm³/h'), { status: 'wrongPage', foundOnPage: 2 });
    assert.deepEqual(check({ page: 2, quote: 'Rated flow 3.5 m³/h' }, 3.5, 'm³/h'), { status: 'notInDocument' });
    assert.deepEqual(check({ page: 2, quote: 'Rated flow 2.5 m³/h' }, 2.6, 'm³/h'), { status: 'valueNotInQuote' });
    assert.deepEqual(check({ page: 2, quote: 'Suction tank pressure 1.2 bar' }, 1.2, 'kg'), { status: 'valueNotInQuote' });
    assert.equal(check({ page: 9, quote: 'Rated flow 2.5 m³/h' }, 2.5, 'm³/h').status, 'noPage');
    assert.equal(check({ page: 2, quote: '' }, 2.5, '').status, 'noQuote');
    assert.equal(check({ page: 2, quote: 'x'.repeat(301) }, 2.5, '').status, 'quoteTooLong');
    assert.equal(checkCitation({ source: { page: 2, quote: 'Rated flow 2.5' }, value: 2.5, unit: '' }, null).status, 'documentUnavailable');
});

test('a quote is compared as words: case, spacing, hyphens at line ends, quotes and dashes do not matter', () => {
    assert.equal(citationText('Heat\u00adtransfer  AREA'), citationText('heattransfer area'));
    assert.equal(citationText('heat-\ntransfer'), citationText('heattransfer'));
    assert.equal(citationText('“rated” – flow'), citationText('"rated" - flow'));
    assert.ok(quoteHolds('Density 1,000.5 kg/m³', 1000.5, 'kg/m³'));
    assert.ok(quoteHolds('Capacitance 2.0E-9 m3/Pa', 2e-9, 'm3/Pa'));
    assert.ok(quoteHolds('Area 4,2 m²', 4.2, 'm²'));
    assert.ok(!quoteHolds('Area 4.2 m²', 42, 'm²'));
    // A unit is the number's own: not a unit whose letters a larger one holds, nor the unit of another number in the quote.
    for (const [quote, value, unit] of [['Power 5 kW', 5, 'W'], ['5 mm', 5, 'm'], ['Flow 5 m³/h', 5, 'm³'], ['Flow 2.5 m³/h at 3 bar', 2.5, 'bar'], ['Power 5 kW, speed 1450 rpm', 5, 'rpm'], ['Max 10 bar (145 psi)', 145, 'bar']]) {
        assert.equal(quoteHolds(quote, value, unit), null, `${quote} as ${value} ${unit}`);
    }
    assert.ok(quoteHolds('Flow 2.5 m³/h at 3 bar', 3, 'bar'));
    assert.ok(quoteHolds('Max 10 bar (145 psi)', 10, 'bar'));
    // A quote is whole words of the page: "5 bar" is not in "25 bar", nor "2.5 bar" in "12.5 bar".
    assert.equal(checkCitation({ source: { page: 1, quote: '5 bar' }, value: 5, unit: 'bar' }, { pages: ['The intro says 25 bar here'] }).status, 'notInDocument');
    assert.equal(checkCitation({ source: { page: 1, quote: '2.5 bar' }, value: 2.5, unit: 'bar' }, { pages: ['The pump runs at 12.5 bar'] }).status, 'notInDocument');
    assert.equal(checkCitation({ source: { page: 1, quote: 'Rated flow 2.5 m³/h' }, value: 2.5, unit: 'm³/h' }, { pages: ['x Rated flow  2.5  m³/h.'] }).status, 'found');
});

test('Check again finds a quote moved to another page, changed, or gone', () => {
    const source = { page: 2, quote: 'Rated flow 2.5 m³/h' };
    assert.equal(findQuoteAgain(source, datasheet).status, 'same');
    const moved = { pages: ['Contents', 'Introduction', datasheet.pages[1]] };
    assert.deepEqual({ ...findQuoteAgain(source, moved), text: undefined }, { status: 'moved', page: 3, text: undefined });
    const changed = { pages: [datasheet.pages[0], 'OPERATING CONDITIONS\nRated flow  2.8  m³/h', datasheet.pages[2]] };
    const again = findQuoteAgain(source, changed);
    assert.equal(again.status, 'changed');
    assert.match(again.text, /2\.8/);
    assert.equal(findQuoteAgain(source, { pages: ['Nothing here'] }).status, 'vanished');
});

test('the pages a request sends: the named document\'s best pages, within the budget, and the pages asked for after', () => {
    const documents = [{ id: 1, name: 'pump-p101-datasheet.pdf', pages: 3 }, { id: 2, name: 'exchanger-drawing.pdf', pages: 2 }];
    const texts = new Map([[1, datasheet], [2, { pages: ['E-201 drawing', 'Heat transfer area  4.2  m²'] }]]);
    assert.deepEqual(documentsNamed(documents, 'take it from the pump datasheet').map((item) => item.id), [1]);
    const pages = documentPages({ documents, texts, request: 'Set the rated flow from the pump datasheet', quantities: [] });
    assert.ok(pages.some((page) => page.document === 1 && page.page === 2));
    assert.ok(pages.every((page) => page.document === 1));
    const tight = documentPages({ documents, texts, request: 'rated flow suction pressure motor speed', budget: 60 });
    assert.ok(tight.reduce((sum, page) => sum + page.text.length, 0) <= 60 || tight.length === 1);
    const asked = pagesAskedFor({ asked: [{ document: 2, page: 2 }, { lookingFor: 'motor speed' }], documents, texts, sent: [{ document: 1, page: 2 }] });
    assert.ok(asked.some((page) => page.document === 2 && page.page === 2));
    assert.ok(asked.some((page) => page.document === 1 && page.page === 3));
    assert.ok(!asked.some((page) => page.document === 1 && page.page === 2), 'a page sent already is not sent again');
    // A document that may not be sent gives no page, asked for by number or by what to look for.
    assert.deepEqual(pagesAskedFor({ asked: [{ document: 2, page: 2 }, { document: 2, lookingFor: 'area' }], documents: documents.filter((item) => item.id === 1), texts }), []);
    assert.ok(documentPageBudget.local < documentPageBudget.hosted);
    assert.deepEqual(modelQuantityWords({ nodes: [{ states: [{ name: 'Level', unit: 'm' }], sourceTerms: [{ parameters: [{ name: 'Leak' }] }] }], edges: [], sharedParameters: [{ name: 'Gravity', unit: 'm/s^2' }] }), ['Level', 'm', 'Leak', 'Gravity', 'm/s^2']);
});

test('a pages answer names a document and a page, or what to look for', () => {
    assert.equal(validateAssistantPagesRequest({ responseKind: 'pages', pages: [{ document: 1, page: 4 }, { lookingFor: 'area' }, { document: 2, lookingFor: 'flow' }] }), true);
    for (const pages of [[], [{ page: 4 }], [{ document: 1 }], [{ document: 1, page: 0 }], [{ document: 1, page: 2, lookingFor: 'x' }], Array.from({ length: 11 }, () => ({ lookingFor: 'x' }))]) {
        assert.throws(() => validateAssistantPagesRequest({ responseKind: 'pages', pages }), (error) => error.key === 'assistant.proposal.notPagesRequest', JSON.stringify(pages));
    }
});

test('the schema takes a value\'s source on each operation that sets a value, and a pages answer', async () => {
    const schema = JSON.parse(await readFile(new URL('../schemas/assistantOperations.schema.json', import.meta.url), 'utf8'));
    const source = schema.$defs.valueSource;
    assert.deepEqual([...source.required].sort(), ['document', 'page', 'quote']);
    assert.equal(source.additionalProperties, false);
    assert.equal(source.properties.quote.maxLength, 300);
    for (const kind of ['addState', 'addParameter', 'addSharedParameter', 'updateState', 'updateParameter']) {
        assert.equal(schema.$defs[kind].properties.source?.$ref, '#/$defs/valueSource', kind);
    }
    assert.ok(schema.oneOf.some((choice) => choice.$ref === '#/$defs/pages'));
    assert.equal(schema.$defs.pages.properties.pages.maxItems, 10);
});

// A small model and its pump datasheet, as the applier's options give them.
function pumpModel() {
    return {
        format: 'konjugate', version: 1, metadata: { units: 'SI' }, runConfigurations: [],
        documents: [{ id: 1, name: 'pump-p101-datasheet.pdf', link: { path: '/documents/pump-p101-datasheet.pdf', relativePath: 'pump-p101-datasheet.pdf' }, sha256: 'a'.repeat(64), size: 2000, pages: 3, sendTo: 'local' }],
        nodes: [
            { id: 1, name: 'Tank', position: [0, 0, 0], states: [{ id: 2, name: 'Pressure', symbol: 'pressure', initialValue: 100000, unit: 'Pa' }], sourceTerms: [], numerics: { substepsPerGlobalStep: 1 }, appearance: { shape: 'box', color: '#336699' } },
            { id: 3, name: 'Pipe', position: [2, 0, 0], states: [{ id: 4, name: 'Flow', symbol: 'flow', initialValue: 0, unit: 'm³/h' }], sourceTerms: [], numerics: { substepsPerGlobalStep: 1 }, appearance: { shape: 'box', color: '#336699' } }
        ],
        edges: [{ id: 5, name: 'Feed', source: { nodeId: 1, stateId: 2 }, target: { nodeId: 3, stateId: 4 }, directionality: 'directed', parameters: [{ id: 6, name: 'Rated flow', symbol: 'q', value: 1, unit: 'm³/h', mode: 'constant' }, { id: 7, name: 'Linked', symbol: 'k', value: 1, mode: 'constant', sharedParameterId: 8 }], equation: '', equationModel: { latex: '', output: { role: 'target', stateId: 4 }, bindings: [], mathJson: null } }],
        sharedParameters: [{ id: 8, name: 'Gain', symbol: 'gain', value: 1, mode: 'constant' }]
    };
}
const options = (more = {}) => { let next = 100; return { idFactory: () => next++, documents: pumpModel().documents, documentText: new Map([[1, datasheet]]), ...more }; };
const prepare = (operations, more) => applyAssistantProposal(pumpModel(), { responseKind: 'proposal', proposalVersion: 1, summary: '', assumptions: [], operations }, options(more));
const flow = (document) => document.edges[0].parameters[0];

test('a cited value whose quote holds is applied with its source', () => {
    const { document, changes } = prepare([{ kind: 'updateParameter', parameterRef: 6, value: 2.5, source: { document: 1, page: 2, quote: 'Rated flow 2.5 m³/h' } }]);
    assert.equal(flow(document).value, 2.5);
    assert.deepEqual(flow(document).source, { documentId: 1, page: 2, quote: 'Rated flow 2.5 m³/h' });
    assert.equal(changes[0].citation.status, 'found');
    assert.equal(changes[0].citation.document, 'pump-p101-datasheet.pdf');
    // Converted: the state is in Pa, the datasheet in bar.
    const state = prepare([{ kind: 'updateState', stateRef: 2, initialValue: 120000, source: { document: 1, page: 2, quote: 'Suction tank pressure 1.2 bar' } }]);
    assert.equal(state.document.nodes[0].states[0].initialValue, 120000);
    assert.deepEqual(state.changes[0].citation.from, { value: 1.2, unit: 'bar' });
});

test('a changed value whose quote does not hold is held back, unless the person chooses it', () => {
    const operations = [{ kind: 'updateParameter', parameterRef: 6, value: 2.6, source: { document: 1, page: 2, quote: 'Rated flow 2.5 m³/h' } }];
    const held = prepare(operations);
    assert.equal(flow(held.document).value, 1, 'held back: the value is not changed');
    assert.equal(flow(held.document).source, undefined);
    assert.equal(held.changes[0].citation.status, 'valueNotInQuote');
    assert.equal(held.changes[0].citation.operationIndex, 0);
    assert.equal(held.changes[0].citation.chosen, false);
    const chosen = prepare(operations, { acceptUncited: [0] });
    assert.equal(flow(chosen.document).value, 2.6);
    assert.equal(flow(chosen.document).source, undefined, 'applied anyway, without a source');
    assert.equal(chosen.changes[0].citation.chosen, true);
});

test('a new value whose quote does not hold is applied without a source, and flagged', () => {
    const { document, changes } = prepare([{ kind: 'addParameter', edgeRef: 5, name: 'Speed', symbol: 'n', value: 3000, unit: 'rpm', source: { document: 1, page: 3, quote: 'Speed 2900 rpm' } }]);
    const added = document.edges[0].parameters.find((item) => item.symbol === 'n');
    assert.equal(added.value, 3000);
    assert.equal(added.source, undefined);
    assert.equal(changes[0].citation.adding, true);
    const held = prepare([{ kind: 'addState', nodeRef: 3, name: 'Speed', symbol: 'speed', initialValue: 2900, unit: 'rpm', source: { document: 1, page: 3, quote: 'Speed 2900 rpm' } }]);
    assert.deepEqual(held.document.nodes[1].states.find((item) => item.symbol === 'speed').source, { documentId: 1, page: 3, quote: 'Speed 2900 rpm' });
    const shared = prepare([{ kind: 'addSharedParameter', name: 'Power', symbol: 'power', value: 0.55, unit: 'kW', source: { document: 1, page: 3, quote: 'Rated power 0.55 kW' } }]);
    assert.equal(shared.document.sharedParameters.find((item) => item.symbol === 'power').source.page, 3);
});

test('a value changed without a source loses the one it had; a source names a listed document; a linked parameter takes none', () => {
    const sourced = pumpModel();
    sourced.edges[0].parameters[0] = { ...sourced.edges[0].parameters[0], value: 2.5, source: { documentId: 1, page: 2, quote: 'Rated flow 2.5 m³/h' } };
    const { document } = applyAssistantProposal(sourced, { responseKind: 'proposal', proposalVersion: 1, summary: '', assumptions: [], operations: [{ kind: 'updateParameter', parameterRef: 6, value: 3 }] }, options());
    assert.equal(flow(document).source, undefined);
    // Renamed only: the value and its source stay.
    const renamed = applyAssistantProposal(sourced, { responseKind: 'proposal', proposalVersion: 1, summary: '', assumptions: [], operations: [{ kind: 'updateParameter', parameterRef: 6, name: 'Design flow' }] }, options());
    assert.deepEqual(flow(renamed.document).source, flow(sourced).source);
    assert.throws(() => prepare([{ kind: 'updateParameter', parameterRef: 6, value: 2.5, source: { document: 4, page: 2, quote: 'Rated flow 2.5 m³/h' } }]), (error) => error.name === 'AssistantProposalError' && /no document 4/.test(error.message));
    assert.throws(() => prepare([{ kind: 'updateParameter', parameterRef: 6, value: 2.5, source: 'page 2' }]), (error) => error.name === 'AssistantProposalError' && /source names a document/.test(error.message));
    assert.throws(() => prepare([{ kind: 'updateParameter', parameterRef: 7, value: 2.5, source: { document: 1, page: 2, quote: 'Rated flow 2.5 m³/h' } }]), (error) => error.name === 'AssistantProposalError' && /shared parameter 8/.test(error.message));
});

test('the model context lists the documents and each value\'s source, never a page', () => {
    const sourced = pumpModel();
    sourced.edges[0].parameters[0].source = { documentId: 1, page: 2, quote: 'Rated flow 2.5 m³/h' };
    sourced.nodes[0].states[0].source = { documentId: 1, changedByHand: true };
    const summary = summarizeDocumentForAssistant(sourced);
    assert.deepEqual(summary.documents, [{ id: 1, name: 'pump-p101-datasheet.pdf', pages: 3, sendTo: 'local' }]);
    const text = JSON.stringify(summary);
    assert.match(text, /"source":\{"document":1,"page":2\}/);
    assert.match(text, /"source":\{"document":1,"changedByHand":true\}/);
    assert.doesNotMatch(text, /relativePath|sha256/);
});

test('a value changed by hand says so; renamed or another value changed, it keeps its source', () => {
    const before = pumpModel();
    before.edges[0].parameters[0].source = { documentId: 1, page: 2, quote: 'Rated flow 2.5 m³/h' };
    before.nodes[0].states[0].source = { documentId: 1, page: 2, quote: 'Suction tank pressure 1.2 bar' };
    const renamed = structuredClone(before);
    renamed.edges[0].parameters[0].name = 'Design flow';
    assert.equal(markSourcesChangedByHand(before, renamed), false);
    assert.equal(renamed.edges[0].parameters[0].source.page, 2);
    const changed = structuredClone(before);
    changed.edges[0].parameters[0].value = 4;
    changed.nodes[0].states[0].unit = 'bar';
    assert.equal(markSourcesChangedByHand(before, changed), true);
    assert.deepEqual(changed.edges[0].parameters[0].source, { documentId: 1, changedByHand: true });
    assert.deepEqual(changed.nodes[0].states[0].source, { documentId: 1, changedByHand: true });
    assert.deepEqual(sourceChangedByHand(changed.nodes[0].states[0].source), { documentId: 1, changedByHand: true });
    assert.deepEqual(citedValues(changed).map((item) => [item.kind, item.id, item.documentId]), [['state', 2, 1], ['parameter', 6, 1]]);
});

test('the list as a project keeps it: whole entries only, never text, each sent where the person said', () => {
    const entry = documentEntry(1, { name: 'a.pdf', link: { path: '/x/a.pdf', relativePath: 'a.pdf' }, sha256: 'b'.repeat(64), size: 10, pages: 2, firstLines: ['secret line'], title: 'T' });
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'link', 'name', 'pages', 'sendTo', 'sha256', 'size']);
    assert.deepEqual(normalizeDocuments([entry, { ...entry }, { id: 0, link: { path: '/y' } }, { id: 3 }, { id: 4, link: { relativePath: 'docs/c.pdf' }, sendTo: 'everywhere' }]),
        [entry, { id: 4, name: 'c.pdf', link: { relativePath: 'docs/c.pdf' }, sendTo: 'local' }]);
    assert.equal(nextDocumentId([entry, { id: 4 }]), 5);
    assert.equal(sameDocument([entry], { sha256: 'b'.repeat(64) }), entry);
});

test('where documents may be sent: anywhere from this computer, the allowed ones online, none online for a confidential project but the person\'s own account', () => {
    const documents = [{ id: 1, sendTo: 'local' }, { id: 2, sendTo: 'hosted' }];
    assert.deepEqual(documentsSendable(documents, { provider: { locality: 'local' }, endpoint: 'http://127.0.0.1:11434' }), { allowed: [1, 2], ask: [], refused: [] });
    assert.deepEqual(documentsSendable(documents, { provider: { locality: 'online' } }), { allowed: [2], ask: [1], refused: [] });
    assert.deepEqual(documentsSendable(documents, { provider: { locality: 'online' }, confidential: true }), { allowed: [], ask: [], refused: [1, 2] });
    assert.deepEqual(documentsSendable(documents, { provider: { locality: 'online', vendorTool: true }, confidential: true }), { allowed: [2], ask: [1], refused: [] });
    // A provider not known is taken as online and not the person's own.
    assert.deepEqual(documentsSendable(documents, { provider: null }), { allowed: [2], ask: [1], refused: [] });
    assert.deepEqual(documentsSendable(documents, { provider: null, confidential: true }), { allowed: [], ask: [], refused: [1, 2] });
});

test('documents are linked where they are, found beside a moved project, noticed changed or missing, and copied for Share with documents', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-documents-links-'));
    try {
        const cache = createDocumentTextCache({ directory: join(folder, 'cache') });
        await mkdir(join(folder, 'project', 'docs'), { recursive: true });
        const path = join(folder, 'project', 'docs', 'pump.pdf');
        await writeFile(path, simplePdf(datasheetPages));
        const projectPath = join(folder, 'project', 'plant.kjt');
        assert.deepEqual(documentLink(path, projectPath), { path, relativePath: 'docs/pump.pdf' });
        const described = await describeDocument(path, { projectPath, cache });
        assert.equal(described.pages, 3);
        assert.equal(described.firstLines[0], 'P-101 CENTRIFUGAL PUMP');
        await assert.rejects(describeDocument(join(folder, 'notes.txt'), { cache }), (error) => error.key === 'documents.error.notDocument');
        const documents = [documentEntry(1, described)];
        assert.deepEqual((await documentStatus(documents, { projectPath })).map((item) => item.state), ['found']);
        // A project names only documents of a kind read: never another file, which the app would open, read or copy.
        await writeFile(join(folder, 'secret.txt'), 'not a document');
        assert.equal(await resolveDocument({ path: join(folder, 'secret.txt') }), null);

        // The project and its documents moved together: found by the relative link, the absolute one gone.
        const movedPath = join(folder, 'elsewhere', 'docs', 'pump.pdf');
        await mkdir(join(folder, 'elsewhere', 'docs'), { recursive: true });
        await writeFile(movedPath, await readFile(path));
        await rm(path);
        assert.equal(await resolveDocument(documents[0].link, join(folder, 'elsewhere', 'plant.kjt')), movedPath);
        assert.deepEqual((await documentStatus(documents, { projectPath })).map((item) => item.state), ['missing']);

        // Changed: another version at the same place.
        await writeFile(movedPath, simplePdf([...datasheetPages, ['APPENDIX']]));
        const [changed] = await documentStatus(documents, { projectPath: join(folder, 'elsewhere', 'plant.kjt') });
        assert.equal(changed.state, 'changed');
        assert.equal(changed.path, movedPath);

        // Share with documents: each copied beside the project, linked by its name; one not found is said.
        const share = join(folder, 'share');
        await mkdir(share);
        const copied = await copyDocumentsInto(share, [...documents, { ...documents[0], id: 2, name: 'gone.pdf', link: { path: join(folder, 'gone.pdf') } }], { projectPath: join(folder, 'elsewhere', 'plant.kjt') });
        assert.deepEqual(copied.missing, ['gone.pdf']);
        assert.equal(copied.documents[0].link.relativePath, 'pump.pdf');
        assert.deepEqual(copied.documents[1].link, { relativePath: 'gone.pdf' }, 'one not found is linked by its name beside the shared project');
        assert.equal((await readFile(join(share, 'pump.pdf'))).length, (await readFile(movedPath)).length);
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});

test('a project with documents and sources is saved, opened and saved again the same, with no page of any document in it', async () => {
    const { document } = prepare([
        { kind: 'updateParameter', parameterRef: 6, value: 2.5, source: { document: 1, page: 2, quote: 'Rated flow 2.5 m³/h' } },
        { kind: 'updateState', stateRef: 2, initialValue: 120000, source: { document: 1, page: 2, quote: 'Suction tank pressure 1.2 bar' } }
    ]);
    const text = `${JSON.stringify(document, null, 4)}\n`;
    const bytes = await encodeProjectFile(text);
    const { content } = await decodeProjectBundle(bytes);
    assert.equal(content, text);
    assert.equal(Buffer.compare(await encodeProjectFile(content), bytes), 0);
    const opened = JSON.parse(content);
    assert.deepEqual(opened.documents, pumpModel().documents);
    assert.deepEqual(flow(opened).source, { documentId: 1, page: 2, quote: 'Rated flow 2.5 m³/h' });
    // Only the quotes the values cite; no other words of the datasheet.
    assert.doesNotMatch(content, /CENTRIFUGAL|NPSH required|Rated power/);
});

test('the packaged app keeps the files of PDF.js the reader loads, and only those', async () => {
    const { onDemandPackages } = await import('../scripts/bundlePackagedApp.mjs');
    const reader = await readFile(new URL('../src/documentText.mjs', import.meta.url), 'utf8');
    const kept = onDemandPackages['pdfjs-dist'];
    for (const path of reader.matchAll(/'pdfjs-dist\/([^']+)'/g)) assert.ok(kept.includes(path[1]), `${path[1]} is loaded but not kept`);
    for (const folder of reader.matchAll(/join\(pdfjs, '([a-z_]+)'\)/g)) assert.ok(kept.includes(`${folder[1]}/`), `${folder[1]}/ is read but not kept`);
    for (const path of kept) assert.ok((await import('node:fs')).existsSync(new URL(`../node_modules/pdfjs-dist/${path}`, import.meta.url)), path);
    // The window draws pages without text with the same builds, and reads their character maps, fonts and image decoders (stage 2).
    const drawer = await readFile(new URL('../src/renderer/documentPictures.mjs', import.meta.url), 'utf8');
    const { pdfjsBuilds } = await import('../src/renderer/documentPictures.mjs');
    for (const path of Object.values(pdfjsBuilds)) assert.ok(kept.includes(path), `${path} is loaded by the window but not kept`);
    assert.match(drawer, /new URL\('\.\.\/\.\.\/node_modules\/pdfjs-dist\/', import\.meta\.url\)/, 'the packaging finds the package by this literal path');
    assert.doesNotMatch(drawer, /import\(\s*['"]/, 'a literal import would be followed into the web edition\'s copy');
    for (const folder of drawer.matchAll(/new URL\('([a-z_]+\/)', pdfjsRoot\)/g)) assert.ok(kept.includes(folder[1]), `${folder[1]} is read by the window but not kept`);
    assert.equal([...drawer.matchAll(/new URL\('([a-z_]+\/)', pdfjsRoot\)/g)].length, 3);
});
