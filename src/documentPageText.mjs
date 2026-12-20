/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A PDF page's text as Konjugate reads it (docs/proposals/assistantDocuments.md): its pieces of text (PDF.js's text items) grouped into
// lines by the height they stand at, each line's pieces in order across, a gap wider than a space kept as two spaces so a table's columns
// stay apart. The same layout serves the reading in the main process (src/documentText.mjs) and the document viewer, which marks a
// quote on the page by where its words are in this text (src/documentQuoteMarks.mjs). No Node or DOM here: both sides import it.

// { text, pieces }: the page's text (its lines joined by '\n') and, for each piece in it, { item, start, length, at }: which of `items`
// it is (its index), the part of its string the text holds (from `start`, `length` characters) and where that part begins in `text`.
export function pageLayout(items) {
    const pieces = [];
    items.forEach((item, index) => {
        if (typeof item?.str !== 'string' || !item.str.trim()) return;
        pieces.push({ index, text: item.str, x: item.transform[4], y: item.transform[5], size: Math.abs(item.transform[3]) || 10, width: item.width ?? 0 });
    });
    pieces.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines = [];
    for (const piece of pieces) {
        const line = lines.find((candidate) => Math.abs(candidate.y - piece.y) <= Math.max(candidate.size, piece.size) / 3);
        if (line) line.pieces.push(piece);
        else lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
    }
    lines.sort((a, b) => b.y - a.y);
    let text = '';
    const placed = [];
    for (const line of lines) {
        const ordered = line.pieces.sort((a, b) => a.x - b.x);
        let lineText = '';
        const linePieces = [];
        let end = null;
        for (const piece of ordered) {
            if (end !== null) lineText += piece.x - end > piece.size * 1.5 ? '  ' : piece.x - end > piece.size * 0.1 ? ' ' : '';
            linePieces.push({ item: piece.index, at: lineText.length, length: piece.text.length });
            lineText += piece.text;
            end = piece.x + piece.width;
        }
        // Space at the line's end is not part of it.
        const kept = lineText.replace(/[ \t]+$/, '');
        if (!kept) continue;
        if (text) text += '\n';
        for (const piece of linePieces) {
            const length = Math.min(piece.length, kept.length - piece.at);
            if (length > 0) placed.push({ item: piece.item, start: 0, length, at: text.length + piece.at });
        }
        text += kept;
    }
    return { text, pieces: placed };
}

// A page of a document read as text (stage 6, src/documentFormats.mjs) laid out as pageLayout lays out a PDF's: { text, pieces, lines },
// `text` the page's text as read, `pieces` as pageLayout's with `item` counting the page's pieces in order, and `lines` what the viewer
// draws: each line a list of { text, item } (a spreadsheet's line its cells, tab-separated in the text; another's line one piece). An
// empty cell is { text: '', item: null }.
export function textPageLayout(text, kind) {
    const source = String(text ?? '');
    const pieces = [];
    const lines = [];
    let at = 0;
    for (const line of source.split('\n')) {
        const parts = kind === 'sheet' ? line.split('\t') : [line];
        const drawn = [];
        let offset = at;
        for (const part of parts) {
            if (part) {
                drawn.push({ text: part, item: pieces.length });
                pieces.push({ item: pieces.length, start: 0, length: part.length, at: offset });
            } else drawn.push({ text: '', item: null });
            offset += part.length + 1;
        }
        lines.push(drawn);
        at += line.length + 1;
    }
    return { text: source, pieces, lines };
}
