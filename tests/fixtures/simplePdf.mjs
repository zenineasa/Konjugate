/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A PDF of plain text written from nothing, for the documents the tests and the evaluation read (docs/proposals/assistantDocuments.md):
// an invented pump's datasheet, an invented exchanger's drawing, written by us, so there is nothing to license. Each page is a list of
// lines; a line is a string, or an array of cells set out in columns as a table's row is. Helvetica, in WinAnsi, which covers the
// degree sign, the micro sign and the superscript two and three; the file's cross-reference table is exact, so any reader opens it.
// simplePdf(pages, { title }) → Uint8Array.

const winAnsi = new Map([['€', 0x80], ['–', 0x96], ['—', 0x97], ['‘', 0x91], ['’', 0x92], ['“', 0x93], ['”', 0x94], ['•', 0x95]]);

function encodeText(text) {
    const bytes = [];
    for (const character of text) {
        const code = character.codePointAt(0);
        const byte = winAnsi.get(character) ?? (code < 256 ? code : 0x3f);
        if (byte === 0x28 || byte === 0x29 || byte === 0x5c) bytes.push(0x5c, byte);
        else bytes.push(byte);
    }
    return bytes;
}

const ascii = (text) => [...text].map((character) => character.charCodeAt(0));

export function simplePdf(pages, { title = 'Document' } = {}) {
    const objects = [];
    const add = (bytes) => { objects.push(bytes); return objects.length; };
    const catalog = add(null);
    const pagesObject = add(null);
    const font = add(ascii('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    const info = add([...ascii('<< /Title ('), ...encodeText(title), ...ascii(') /Producer (Konjugate tests) >>')]);
    const pageIds = [];
    for (const lines of pages) {
        const content = [];
        let y = 800;
        for (const line of lines) {
            const cells = Array.isArray(line) ? line : [line];
            const size = typeof line === 'string' && line === line.toUpperCase() && /[A-Z]/.test(line) ? 14 : 10;
            cells.forEach((cell, column) => {
                content.push(...ascii(`BT /F1 ${size} Tf ${50 + column * 160} ${y} Td (`), ...encodeText(String(cell)), ...ascii(') Tj ET\n'));
            });
            y -= size + 6;
        }
        const stream = add([...ascii(`<< /Length ${content.length} >>\nstream\n`), ...content, ...ascii('\nendstream')]);
        pageIds.push(add(ascii(`<< /Type /Page /Parent ${pagesObject} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`)));
    }
    objects[catalog - 1] = ascii(`<< /Type /Catalog /Pages ${pagesObject} 0 R >>`);
    objects[pagesObject - 1] = ascii(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
    const out = [...ascii('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a];
    const offsets = [];
    objects.forEach((bytes, index) => {
        offsets.push(out.length);
        out.push(...ascii(`${index + 1} 0 obj\n`), ...bytes, ...ascii('\nendobj\n'));
    });
    const table = out.length;
    out.push(...ascii(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`));
    for (const offset of offsets) out.push(...ascii(`${String(offset).padStart(10, '0')} 00000 n \n`));
    out.push(...ascii(`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${table}\n%%EOF\n`));
    return Uint8Array.from(out);
}
