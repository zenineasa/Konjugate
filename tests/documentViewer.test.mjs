/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's own document viewer, stage 4 (docs/proposals/assistantDocuments.md): a page's text laid out as Konjugate reads it, with each
// piece of it traced to the text item it came from, and a value's quote found in it as the citation check finds it and marked over the
// pieces its words are in.

import assert from 'node:assert/strict';
import test from 'node:test';
import { citationText } from '../src/documentCitations.mjs';
import { pageLayout } from '../src/documentPageText.mjs';
import { citationTextWithSources, quoteMarks } from '../src/documentQuoteMarks.mjs';
import { readPdfText } from '../src/documentText.mjs';
import { simplePdf } from './fixtures/simplePdf.mjs';

// A text item as PDF.js gives it: its string, where it starts (x, y in points), its size and its width.
const item = (str, x, y, { size = 10, width = str.length * size * 0.5 } = {}) => ({ str, transform: [size, 0, 0, size, x, y], width });

// The reading before the layout kept where each piece came from (src/documentText.mjs's pageLines), to show the text is the same.
function earlierReading(items) {
    const pieces = items.filter((entry) => typeof entry.str === 'string' && entry.str.trim())
        .map((entry) => ({ text: entry.str, x: entry.transform[4], y: entry.transform[5], size: Math.abs(entry.transform[3]) || 10, width: entry.width ?? 0 }));
    pieces.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const piece of pieces) {
        const line = lines.find((candidate) => Math.abs(candidate.y - piece.y) <= Math.max(candidate.size, piece.size) / 3);
        if (line) line.pieces.push(piece);
        else lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
    }
    lines.sort((a, b) => b.y - a.y);
    return lines.map((line) => {
        let text = '';
        let end = null;
        for (const piece of line.pieces.sort((a, b) => a.x - b.x)) {
            if (end !== null) text += piece.x - end > piece.size * 1.5 ? '  ' : piece.x - end > piece.size * 0.1 ? ' ' : '';
            text += piece.text;
            end = piece.x + piece.width;
        }
        return text.replace(/[ \t]+$/, '');
    }).filter(Boolean).join('\n');
}

const table = [
    item('OPERATING CONDITIONS', 50, 700, { size: 14 }),
    item('2.5', 200, 650), item('Rated flow', 50, 650), item('m³/h', 260, 650),
    item(' ', 300, 650), item('', 0, 0),
    item('Suction tank ', 50, 630), item('pressure', 116, 630.5), item('1.2', 200, 630), item('bar   ', 260, 630),
    item('NPSH required 3.1 m', 50, 610)
];

test('the page is read as it was, each piece of the text traced to the item it came from', () => {
    const layout = pageLayout(table);
    assert.equal(layout.text, earlierReading(table));
    assert.match(layout.text, /^Rated flow {2}2\.5 {2}m³\/h$/m);
    for (const piece of layout.pieces) {
        assert.equal(layout.text.slice(piece.at, piece.at + piece.length), table[piece.item].str.slice(piece.start, piece.start + piece.length));
    }
    // An item of space alone, or empty, is not in the text; a line's trailing space is cut from its last piece.
    assert.ok(!layout.pieces.some((piece) => piece.item === 4 || piece.item === 5));
    const bar = layout.pieces.find((piece) => piece.item === 9);
    assert.equal(bar.length, 3);
});

test('a PDF\'s page reads the same through the layout as the main process reads it', async () => {
    const { pages } = await readPdfText(simplePdf([['TITLE'], ['LIMITS', ['Rated temperature', '318 K'], ['Cells', '16']]]));
    assert.match(pages[1], /^Rated temperature {2}318 K$/m);
});

test('the quote\'s text traced back keeps citationText\'s words, character by character', () => {
    for (const text of ['Rated  flow\n2.5 m³/h', 'heat ex-\nchanger rated “5 bar”', 'ΟΔΟΣ ΣΟΦΟΣ', 'ﬁlter\u00ad element – 2 ㎏', 'cafe\u0301 au lait', 'a-\nb-\nc', '  İstanbul  ', '𝐀𝐁 😀 x']) {
        const { text: traced, sources } = citationTextWithSources(text);
        assert.equal(traced, citationText(text), text);
        assert.equal(sources.length, traced.length);
    }
});

test('the quote is marked over the pieces its words are in', () => {
    const layout = pageLayout(table);
    // Within one piece.
    assert.deepEqual(quoteMarks(layout, 'Rated flow'), [{ item: 2, start: 0, end: 10 }]);
    // Across pieces on a line, with the column gap's spaces read as one.
    assert.deepEqual(quoteMarks(layout, 'rated flow 2.5 m³/h'), [{ item: 2, start: 0, end: 10 }, { item: 1, start: 0, end: 3 }, { item: 3, start: 0, end: 4 }]);
    // Across pieces split mid-phrase (the space between the words is the first piece's), and part of a piece.
    assert.deepEqual(quoteMarks(layout, 'tank pressure'), [{ item: 6, start: 8, end: 13 }, { item: 7, start: 0, end: 8 }]);
    assert.deepEqual(quoteMarks(layout, 'required 3.1 m'), [{ item: 10, start: 5, end: 19 }]);
    // Across lines.
    assert.deepEqual(quoteMarks(layout, 'm³/h Suction'), [{ item: 3, start: 0, end: 4 }, { item: 6, start: 0, end: 7 }]);
});

test('the quote is found as the citation check finds it: case, dashes, a word broken at a line\'s end, whole words only', () => {
    const page = [item('Maximum pressure – 25 bar; test at 5 bar', 50, 700), item('Heat ex-', 50, 680), item('changer rating', 50, 660)];
    const layout = pageLayout(page);
    assert.deepEqual(quoteMarks(layout, 'MAXIMUM PRESSURE - 25 BAR'), [{ item: 0, start: 0, end: 25 }]);
    // "5 bar" is not marked inside "25 bar": the one standing alone is.
    assert.deepEqual(quoteMarks(layout, '5 bar'), [{ item: 0, start: 35, end: 40 }]);
    // The hyphen and the line's end are part of the words marked.
    assert.deepEqual(quoteMarks(layout, 'heat exchanger'), [{ item: 1, start: 0, end: 8 }, { item: 2, start: 0, end: 7 }]);
    // A character outside the BMP (two UTF-16 units) before the quote does not move its marks.
    const astral = pageLayout([item('𝐀𝐁 note 😀 rated 5 bar', 50, 700)]);
    assert.deepEqual(quoteMarks(astral, 'rated 5 bar'), [{ item: 0, start: 13, end: 24 }]);
    assert.equal(quoteMarks(layout, '30 bar'), null);
    assert.equal(quoteMarks(layout, 'ssure'), null);
    assert.equal(quoteMarks(layout, ''), null);
    assert.equal(quoteMarks(pageLayout([]), 'anything'), null);
});
