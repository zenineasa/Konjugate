/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Documents read as text (docs/proposals/assistantDocuments.md, stage 6): spreadsheets, plain text and Word read into pages, cited and
// checked as a PDF's pages are, and drawn by the viewer from the same text.

import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkCitation, findQuoteAgain, unitInHeader } from '../src/documentCitations.mjs';
import { decodeText, delimitedRows, readTextDocument, rowsPerPage, sheetPages, textPages } from '../src/documentFormats.mjs';
import { documentExtensions, documentKind, documentMediaType, notReadError, readDocumentWith } from '../src/documentKinds.mjs';
import { describeDocument } from '../src/documentLinks.mjs';
import { textPageLayout } from '../src/documentPageText.mjs';
import { quoteMarks } from '../src/documentQuoteMarks.mjs';
import { documentPages, isPicturePageOf } from '../src/documentSearch.mjs';
import { createDocumentTextCache } from '../src/documentText.mjs';
import { localizedMessage } from '../src/i18n.mjs';
import { createWebDocumentLinks } from '../src/webDocumentLinks.mjs';
import { simpleDocx, simpleXlsx, wordParagraph, wordTable } from './fixtures/simpleOffice.mjs';

const utf8 = (text) => new TextEncoder().encode(text);

test('each kind is known by its name, and an older Office format is refused with what to do', () => {
    assert.equal(documentKind('pump.csv'), 'sheet');
    assert.equal(documentKind('pump.TSV'), 'sheet');
    assert.equal(documentKind('limits.xlsx'), 'sheet');
    assert.equal(documentKind('limits.xlsm'), 'sheet');
    assert.equal(documentKind('notes.txt'), 'text');
    assert.equal(documentKind('README.md'), 'text');
    assert.equal(documentKind('report.docx'), 'word');
    assert.equal(documentKind('drawing.pdf'), 'pdf');
    assert.equal(documentKind('nameplate.png'), 'picture');
    assert.equal(documentKind('model.fmu'), null);
    for (const extension of ['csv', 'xlsx', 'txt', 'md', 'docx']) assert.ok(documentExtensions.includes(extension));
    assert.match(localizedMessage(notReadError('old-limits.xls')), /XLS\b.*XLSX/);
    assert.match(localizedMessage(notReadError('C:\\work\\report.doc')), /DOC\b.*DOCX/);
    assert.match(localizedMessage(notReadError('photo.heic')), /JPEG/);
    assert.match(localizedMessage(notReadError('/work/model.fmu')), /^model\.fmu /);
    assert.equal(documentMediaType('a.csv'), 'text/csv');
    assert.equal(documentMediaType('a.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    assert.equal(documentMediaType('a.png'), 'image/png');
});

test('a CSV is read with its separator found, quoted fields whole, and its rows numbered as written', () => {
    const rows = delimitedRows('Pump;Flow [m³/h];Note\nCP-40;12,5;"says ""fast""; really"\nCP-50;18;"two\nlines"\n');
    assert.deepEqual(rows.map((row) => row.cells), [['Pump', 'Flow [m³/h]', 'Note'], ['CP-40', '12,5', 'says "fast"; really'], ['CP-50', '18', 'two\nlines']]);
    assert.deepEqual(rows.map((row) => row.number), [1, 2, 3]);
    assert.deepEqual(delimitedRows('a,b\r\n1,2\r\n').map((row) => row.cells), [['a', 'b'], ['1', '2']]);
    assert.deepEqual(delimitedRows('a\tb\n1\t2', '\t').map((row) => row.cells), [['a', 'b'], ['1', '2']]);
    const read = readTextDocument('csv', utf8('Pump,Flow [m³/h]\nCP-40,12.5\nCP-50,"18"\n'));
    assert.equal(read.kind, 'sheet');
    assert.deepEqual(read.pages, ['Pump\tFlow [m³/h]\nCP-40\t12.5\nCP-50\t18']);
    assert.deepEqual(read.pageNames, [{ sheet: '', from: 1, to: 3, header: true }]);
});

test('a long sheet is pages of rows, each beginning with its header row and naming the rows it holds', () => {
    const rows = [{ number: 1, cells: ['Time [s]', 'Flow [m³/h]'] }];
    for (let i = 1; i <= 120; i += 1) rows.push({ number: i + 1, cells: [String(i), String(10 + i / 10)] });
    rows.splice(30, 0, { number: 999, cells: ['', ''] });
    const { pages, pageNames } = sheetPages([{ name: 'Run 3', rows }]);
    assert.equal(pages.length, 3);
    assert.deepEqual(pageNames.map((name) => [name.sheet, name.from, name.to, name.header]), [['Run 3', 1, 51, true], ['Run 3', 52, 101, true], ['Run 3', 102, 121, true]]);
    for (const page of pages) assert.equal(page.split('\n')[0], 'Time [s]\tFlow [m³/h]');
    assert.equal(pages[0].split('\n').length, rowsPerPage + 1);
    assert.equal(pages[1].split('\n')[1], '51\t15.1');
    // Wide rows make shorter pages; a row of numbers is no header; an empty sheet is no page.
    const wide = sheetPages([{ name: '', rows: Array.from({ length: 30 }, (_, i) => ({ number: i + 1, cells: [String(i), String(i).padStart(400, '7')] })) }]);
    assert.ok(wide.pages.length > 1 && wide.pageNames.every((name) => !name.header));
    const both = sheetPages([{ name: 'Empty', rows: [] }, { name: 'Data', rows: [{ number: 4, cells: ['1', '2'] }, { number: 5, cells: ['3', '4'] }] }]);
    assert.deepEqual(both.pageNames, [{ sheet: 'Data', from: 4, to: 5, header: false }]);
    assert.deepEqual(sheetPages([]).pages, ['']);
});

test('plain text is split at its form feeds, or into pages at line ends, and decoded from what it was written in', () => {
    assert.deepEqual(textPages('Page one\n\fPage two  \nend\n'), ['Page one', 'Page two\nend']);
    const long = Array.from({ length: 400 }, (_, i) => `Line ${i} of the installation notes, with a value of ${i} kPa.`).join('\n');
    const pages = textPages(long);
    assert.ok(pages.length > 5);
    assert.ok(pages.every((page) => page.length <= 3000));
    assert.equal(pages.join('\n'), long);
    const oneLine = 'word '.repeat(2000).trim();
    const cut = textPages(oneLine);
    assert.ok(cut.length >= 3 && cut.every((page) => page.length <= 3000));
    assert.equal(cut.join(' ').replace(/\s+/g, ' '), oneLine);
    assert.deepEqual(textPages(''), ['']);
    assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('Temperatur 318 K')])), 'Temperatur 318 K');
    assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x4b, 0x00, 0xb3, 0x00])), 'K³');
    assert.equal(decodeText(new Uint8Array([0x32, 0x30, 0xb0, 0x43])), '20°C');
    assert.throws(() => decodeText(new Uint8Array([0x50, 0x4b, 0, 0, 0, 0, 1, 2])), (error) => error.key === 'documents.error.notText');
});

test('an Excel workbook is read sheet by sheet, its numbers, percentages, dates and strings as Excel shows them', () => {
    const bytes = simpleXlsx([
        { name: 'Limits', rows: [['Part', 'Rated temperature [K]', 'Efficiency', 'Tested', 'OK'], ['BM-48', 319, { value: 0.925, style: 'percent' }, { value: 45658, style: 'date' }, true], [{ inline: 'BM-60 & spare' }, 0.1 + 0.2, null, null, false]] },
        { name: 'Notes', rows: [['Checked by the supplier']] }
    ], { title: 'Battery limits' });
    const read = readTextDocument('xlsx', bytes);
    assert.equal(read.title, 'Battery limits');
    assert.deepEqual(read.pages, ['Part\tRated temperature [K]\tEfficiency\tTested\tOK\nBM-48\t319\t92.5%\t2025-01-01\tTRUE\nBM-60 & spare\t0.3\t\t\tFALSE', 'Checked by the supplier']);
    assert.deepEqual(read.pageNames, [{ sheet: 'Limits', from: 1, to: 3, header: true }, { sheet: 'Notes', from: 1, to: 1, header: false }]);
    assert.equal(readTextDocument('xlsx', simpleXlsx([{ name: 'S', rows: [[{ value: 0, style: 'date' }]] }], { date1904: true })).pages[0], '1904-01-01');
    // A password makes it an encrypted compound file, not a zip; a file that is no archive at all cannot be read.
    assert.throws(() => readTextDocument('xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])), (error) => error.key === 'documents.error.passwordProtected');
    assert.throws(() => readTextDocument('xlsx', utf8('not a workbook')), (error) => error.key === 'documents.error.notReadable');
});

test('a Word document is read in the pages Word last laid out, its tables as rows, text it shows once and nothing it does not', () => {
    const body = [
        wordParagraph('BATTERY MODULE BM-48'),
        '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr><w:r><w:t>Rated temperature</w:t></w:r><w:r><w:tab/><w:t>318 K</w:t></w:r></w:p>',
        '<w:p><w:r><w:t>Old value </w:t></w:r><w:del><w:r><w:delText>300 K</w:delText></w:r></w:del><w:moveFrom><w:r><w:t>moved away</w:t></w:r></w:moveFrom><w:r><w:t>replaced</w:t></w:r></w:p>',
        '<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent><w:p><w:r><w:t>Boxed note</w:t></w:r></w:p></w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>Boxed note</w:t></w:r></w:p></w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent><w:t>after the box</w:t></w:r></w:p>',
        '<w:p><w:r><w:lastRenderedPageBreak/><w:t>OPERATING LIMITS</w:t></w:r></w:p>',
        wordTable([['Quantity', 'Value'], ['Cells', '16'], ['Mass', '']]),
        '<w:p><w:r><w:t>Line one</w:t><w:br/><w:t>line two</w:t><w:br w:type="page"/><w:t>Last page</w:t><w:noBreakHyphen/><w:t>end</w:t></w:r></w:p>'
    ].join('');
    const read = readTextDocument('docx', simpleDocx(body, { title: 'BM-48 datasheet' }));
    assert.equal(read.kind, 'word');
    assert.equal(read.title, 'BM-48 datasheet');
    assert.deepEqual(read.pages, [
        'BATTERY MODULE BM-48\nRated temperature\t318 K\nOld value replaced\nBoxed note\nafter the box',
        'OPERATING LIMITS\nQuantity\tValue\nCells\t16\nMass\nLine one\nline two',
        'Last page-end'
    ]);
    // A document with no page break anywhere is split as plain text.
    const long = Array.from({ length: 200 }, (_, i) => wordParagraph(`Paragraph ${i} about the module's thermal limits and how they were tested.`)).join('');
    assert.ok(readTextDocument('docx', simpleDocx(long)).pages.length > 3);
});

test('every kind is read through one reader, and refused there for what it is', async () => {
    const readPdf = async () => ({ pages: ['pdf page'], title: 'PDF' });
    assert.deepEqual(await readDocumentWith({ bytes: utf8('x'), sha256: 'a', name: 'a.pdf', readPdf }), { version: 1, sha256: 'a', pages: ['pdf page'], title: 'PDF' });
    const csv = await readDocumentWith({ bytes: utf8('a,b\n1,2'), sha256: 'b', name: 'a.csv', readPdf });
    assert.equal(csv.kind, 'sheet');
    assert.equal(csv.version, 1);
    await assert.rejects(readDocumentWith({ bytes: utf8('x'), sha256: 'c', name: 'a.xls', readPdf }), (error) => error.key === 'documents.error.olderFormat');
    await assert.rejects(readDocumentWith({ bytes: utf8('x'), sha256: 'd', name: 'a.png', readPdf }), (error) => error.key === 'documents.error.notPicture');
});

test('a spreadsheet row is cited with the unit its column header gives, converted as any unit is', () => {
    const text = readTextDocument('csv', utf8('Part,Rated temperature [K],Flow (m³/h),Cells\nBM-48,318,12.5,16\nBM-60,321,18,20\n'));
    const cite = (quote, value, unit) => checkCitation({ source: { page: 1, quote }, value, unit }, text).status;
    assert.equal(cite('BM-48 318 12.5 16', 318, 'K'), 'found');
    assert.equal(cite('BM-48 318 12.5 16', 12.5, 'm^3/h'), 'found');
    assert.deepEqual(checkCitation({ source: { page: 1, quote: 'BM-48 318 12.5 16' }, value: 44.85, unit: 'degC' }, text), { status: 'found', from: { value: 318, unit: 'K' } });
    assert.equal(cite('BM-48 318 12.5 16', 16, ''), 'found');
    // The value must be in the row quoted, in a column whose header gives a unit it converts to.
    assert.equal(cite('BM-60 321 18 20', 318, 'K'), 'valueNotInQuote');
    assert.equal(cite('BM-48 318 12.5 16', 318, 'kg'), 'valueNotInQuote');
    assert.equal(cite('BM-48 319', 319, 'K'), 'notInDocument');
    // Not for a page whose first line is not a header.
    const headerless = readTextDocument('csv', utf8('318,12.5\n321,18\n'));
    assert.equal(checkCitation({ source: { page: 1, quote: '318 12.5' }, value: 318, unit: 'K' }, headerless).status, 'valueNotInQuote');
    assert.deepEqual(['Flow [m³/h]', 'Flow (m3/h)', 'Pressure, bar', 'Q / (m³/h)', 'Power in kW', 'Name'].map(unitInHeader), ['m³/h', 'm3/h', 'bar', 'm³/h', 'kW', '']);
});

test('a page of a document read as text is never a page without text, however little it holds', () => {
    const text = readTextDocument('csv', utf8('Part,T [K]\nA,1\n'));
    assert.equal(isPicturePageOf(text, 1), false);
    assert.equal(isPicturePageOf({ pages: ['A 1'] }, 1), true);
    const pages = documentPages({ documents: [{ id: 1, name: 'limits.csv' }], texts: new Map([[1, text]]), request: 'the limits', pictures: 4 });
    assert.deepEqual(pages, [{ document: 1, page: 1, text: 'Part\tT [K]\nA\t1' }]);
    assert.notEqual(findQuoteAgain({ page: 1, quote: 'A 2', onPicture: true }, text).status, 'picture');
});

test('the viewer finds a quote over the cells and lines it drew, as the citation check found it', () => {
    const sheet = textPageLayout('Part\tRated temperature [K]\nBM-48\t\t318\nBM-60\t321', 'sheet');
    assert.deepEqual(sheet.lines.map((line) => line.map((part) => part.item)), [[0, 1], [2, null, 3], [4, 5]]);
    assert.deepEqual(quoteMarks(sheet, 'BM-48 318'), [{ item: 2, start: 0, end: 5 }, { item: 3, start: 0, end: 3 }]);
    assert.equal(quoteMarks(sheet, 'BM-48 321'), null);
    const word = textPageLayout('OPERATING LIMITS\nRated temperature\t318 K', 'word');
    assert.deepEqual(quoteMarks(word, 'Rated temperature 318 K'), [{ item: 1, start: 0, end: 23 }]);
});

test('a spreadsheet pointed to on the desktop is linked and its text kept, as a PDF is', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'konjugate-formats-'));
    try {
        const cache = createDocumentTextCache({ directory: join(folder, 'cache') });
        const path = join(folder, 'battery-limits.xlsx');
        await writeFile(path, simpleXlsx([{ name: 'Limits', rows: [['Part', 'Rated temperature [K]'], ['BM-48', 319]] }]));
        const described = await describeDocument(path, { projectPath: join(folder, 'project.kjt'), cache });
        assert.equal(described.name, 'battery-limits.xlsx');
        assert.equal(described.pages, 1);
        assert.deepEqual(described.firstLines, ['Part Rated temperature [K]', 'BM-48 319']);
        assert.deepEqual((await cache.usage()).documents, 1);
        await writeFile(join(folder, 'old.xls'), 'x');
        await assert.rejects(describeDocument(join(folder, 'old.xls'), { cache }), (error) => error.key === 'documents.error.olderFormat');
    } finally {
        await rm(folder, { recursive: true, force: true });
    }
});

test('the web edition reads a spreadsheet chosen, and gives the viewer its pages', async () => {
    const records = new Map();
    const store = {
        all: async () => [...records.values()],
        put: async (record) => { const key = records.size + 1; records.set(key, { ...record, key }); return key; },
        update: async (key, patch) => { records.set(key, { ...records.get(key), ...patch }); }
    };
    const digest = async (bytes) => `sha-${bytes.length}`;
    const links = createWebDocumentLinks({ store, digest, readPdf: async () => { throw new Error('no PDF here'); } });
    const bytes = utf8('Part,Rated temperature [K]\nBM-48,319\n');
    const file = { name: 'limits.csv', size: bytes.length, lastModified: 1, arrayBuffer: async () => bytes.buffer };
    const linked = await links.link({ file, name: 'limits.csv' });
    assert.equal(linked.pages, 1);
    const found = await links.bytes({ name: 'limits.csv', sha256: linked.sha256 });
    assert.equal(found.kind, 'sheet');
    assert.deepEqual(found.text.pageNames, [{ sheet: '', from: 1, to: 2, header: true }]);
    const text = await links.text({ name: 'limits.csv', sha256: linked.sha256 });
    assert.equal(text.kind, 'sheet');
    assert.deepEqual(text.pageNames, found.text.pageNames);
    assert.match((await links.link({ file, name: 'limits.xls' })).error, /XLSX/);
});
