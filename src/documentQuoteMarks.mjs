/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Where a value's quote is on its page, for the document viewer to mark it (docs/proposals/assistantDocuments.md, stage 4). The quote is
// found as the citation check finds it (citationText's words, whole words only, src/documentCitations.mjs) in the page's text as
// Konjugate reads it (src/documentPageText.mjs), and the words found are traced back to the pieces of text on the page they came from.

import { citationText, wordsAt } from './documentCitations.mjs';

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// `text` as citationText makes it, each character of the result with the index in `text` of the character it came from (and that
// character's length), so a place in the result can be traced back. Mirrors citationText step by step.
export function citationTextWithSources(text) {
    // Normalized a character as it is seen (its marks with it), so what NFKC composes is composed as it is in the whole string.
    let chars = [];
    for (const { segment, index } of graphemes.segment(String(text ?? ''))) {
        for (const c of segment.normalize('NFKC')) chars.push({ c, from: index, length: segment.length });
    }
    chars = chars.filter((item) => item.c !== '\u00ad');
    // A word broken by a hyphen at a line's end, joined, as the one replace does it: a match takes the letters either side, so the
    // next can begin only after them.
    const joined = [];
    let taken = 0;
    for (let i = 0; i < chars.length; i += 1) {
        if (chars[i].c === '-' && chars[i + 1]?.c === '\n' && i - 1 >= taken && /\p{L}/u.test(chars[i - 1]?.c ?? '') && /\p{Ll}/u.test(chars[i + 2]?.c ?? '')) {
            taken = i + 3;
            i += 1;
            continue;
        }
        joined.push(chars[i]);
    }
    const kinds = joined.map((item) => ({ ...item, c: item.c.replace(/[‘’‚‛′]/, '\'').replace(/[“”„‟″]/, '"').replace(/[‐‑‒–—―−]/, '-') }));
    const spaced = [];
    for (const item of kinds) {
        if (/\s/.test(item.c)) {
            if (spaced.at(-1)?.c !== ' ') spaced.push({ ...item, c: ' ' });
        } else spaced.push(item);
    }
    while (spaced[0]?.c === ' ') spaced.shift();
    while (spaced.at(-1)?.c === ' ') spaced.pop();
    // One entry per UTF-16 unit, as wordsAt's index and the quote's length count (a character outside the BMP is two, both from it).
    const lower = spaced.flatMap((item) => item.c.toLowerCase().split('').map((c) => ({ ...item, c })));
    // Lowercased as a whole, as citationText does (a Greek sigma at a word's end), where that keeps the characters one for one.
    const whole = spaced.map((item) => item.c).join('').toLowerCase().split('');
    if (whole.length === lower.length) whole.forEach((c, i) => { lower[i].c = c; });
    return { text: lower.map((item) => item.c).join(''), sources: lower };
}

// The parts of the page's pieces that hold `quote` ([{ item, start, end }], `item` an index into the page's text items and start/end
// offsets in its string), or null when the page does not hold it. `layout` is pageLayout's.
export function quoteMarks(layout, quote) {
    const wanted = citationText(quote);
    if (!wanted || !layout?.text) return null;
    const { text, sources } = citationTextWithSources(layout.text);
    const at = wordsAt(text, wanted);
    if (at < 0) return null;
    const first = sources[at];
    const last = sources[at + wanted.length - 1];
    if (!first || !last) return null;
    const from = first.from;
    const to = last.from + last.length;
    const marks = [];
    for (const piece of layout.pieces) {
        const start = Math.max(from, piece.at);
        const end = Math.min(to, piece.at + piece.length);
        if (start < end) marks.push({ item: piece.item, start: piece.start + start - piece.at, end: piece.start + end - piece.at });
    }
    return marks.length ? marks : null;
}
