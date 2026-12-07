/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Relationship arrays written as loops in code and FMU export (docs/proposals/largerProjects.md, recommendation 8; docs/relationshipArrays.md).
// An exporter emits each member of an array as it emits any relationship, the lines it writes for it tagged with the id of the array; a run of
// consecutive members of one array whose lines are the same but for their literal numbers and strings is then written once, as a loop over
// the members, with what differs from member to member in compact tables (or worked out, for a column of whole numbers counting up evenly).
// The loop runs the very statements the expanded export runs, in the same order, so the numbers are the same to the bit. Lines of no array
// (every line of a model without arrays) are written exactly as given.

let tableCount = 0;

// Called at the start of each export, so the names of the tables are the same at every export of a model.
export function resetArrayLoopNames() {
    tableCount = 0;
}

// A line as tokens: literal numbers, literal strings (with any prefix such as f of a Python f-string), a comment to the end of the line, and the text between.
function tokenize(line, language) {
    // i18n-ignore-start: regular expressions reading code
    const pattern = language === 'python'
        ? /((?<![\w])(?:[fFrRbBuU]{1,2})?"(?:[^"\\]|\\.)*")|((?<![\w])(?:[fFrRbBuU]{1,2})?'(?:[^'\\]|\\.)*')|(#.*$)|((?<![\w.])\d+(?:\.\d+)?(?:[eE][-+]?\d+)?(?![\w.]))/g
        : /((?<![\w])(?:u8|[LuU])?"(?:[^"\\]|\\.)*")|((?<![\w])(?:u8|[LuU])?'(?:[^'\\]|\\.)*')|(\/\/.*$)|((?<![\w.])\d+(?:\.\d+)?(?:[eE][-+]?\d+)?(?![\w.]))/g;
    // i18n-ignore-end
    const tokens = [];
    let last = 0;
    for (const match of line.matchAll(pattern)) {
        if (match.index > last) tokens.push({ kind: 'text', text: line.slice(last, match.index) });
        const kind = match[1] !== undefined ? 'string' : match[2] !== undefined ? 'char' : match[3] !== undefined ? 'comment' : 'number';
        tokens.push({ kind, text: match[0] });
        last = match.index + match[0].length;
    }
    if (last < line.length) tokens.push({ kind: 'text', text: line.slice(last) });
    return tokens;
}

// The lines of an entry with every literal taken out: two entries of one shape differ in their literals and comments alone.
function shapeOf(lines, language) {
    const tokenized = lines.map((line) => tokenize(line, language));
    const shape = tokenized.map((tokens) => tokens.map((token) => (token.kind === 'text' ? token.text : `\u0000${token.kind}`)).join('')).join('\n');
    return { tokenized, shape };
}

const isWhole = (text) => /^\d+$/.test(text);
const stringPrefix = (value) => value.slice(0, value.search(/["']/));

// Whether `text` (a slice of a Python f-string's body) holds any unescaped { or } interpolation field.
function hasInterpolation(text) {
    for (let index = 0; index < text.length; index += 1) {
        if (text[index] !== '{' && text[index] !== '}') continue;
        if (text[index + 1] === text[index]) { index += 1; continue; }
        return true;
    }
    return false;
}

// The longest common start and end of `texts` that can be cut there: not inside an escape, a pair of UTF-16 halves, or (in an f-string)
// a {…} field.
function commonEnds(texts, fString) {
    const safe = (text, at) => {
        if (at <= 0 || at >= text.length) return true;
        let slashes = 0;
        for (let index = at - 1; index >= 0 && text[index] === '\\'; index -= 1) slashes += 1;
        if (slashes % 2) return false;
        const code = text.charCodeAt(at);
        if (code >= 0xdc00 && code <= 0xdfff) return false;
        if (fString) {
            let depth = 0;
            for (let index = 0; index < at; index += 1) {
                if ((text[index] === '{' || text[index] === '}') && text[index + 1] === text[index]) { index += 1; continue; }
                if (text[index] === '{') depth += 1;
                else if (text[index] === '}') depth -= 1;
            }
            if (depth) return false;
            if ((text[at] === '{' && text[at - 1] === '{') || (text[at] === '}' && text[at - 1] === '}')) return false;
        }
        return true;
    };
    let start = 0;
    const shortest = Math.min(...texts.map((text) => text.length));
    while (start < shortest && texts.every((text) => text[start] === texts[0][start])) start += 1;
    while (start > 0 && !texts.every((text) => safe(text, start))) start -= 1;
    let end = 0;
    while (end < shortest - start && texts.every((text) => text[text.length - 1 - end] === texts[0][texts[0].length - 1 - end])) end += 1;
    while (end > 0 && !texts.every((text) => safe(text, text.length - end))) end -= 1;
    return { start, end };
}

// The loop for a run of entries of one shape, or null when a literal that differs cannot be put in a table (a character literal).
function loopOf(run, language) {
    const first = run[0].tokenized;
    const index = language === 'python' ? 'array_member' : 'arrayMember';
    const tables = [];
    const body = [];
    // A table the same as one already made for this loop is that one.
    const table = (type, values) => {
        const found = tables.find((made) => made.type === type && made.values.length === values.length && made.values.every((value, at) => value === values[at]));
        if (found) return found.name;
        const name = language === 'python' ? `array_table_${tableCount + tables.length}` : `arrayTable${tableCount + tables.length}`;
        tables.push({ name, type, values });
        return name;
    };
    for (let line = 0; line < first.length; line += 1) {
        let text = '';
        for (let position = 0; position < first[line].length; position += 1) {
            const token = first[line][position];
            const values = run.map((entry) => entry.tokenized[line][position].text);
            const same = values.every((value) => value === values[0]);
            if (token.kind === 'text' || same) {
                text += token.text;
                continue;
            }
            if (token.kind === 'comment') continue;
            if (token.kind === 'char') return null;
            if (token.kind === 'number') {
                if (values.every(isWhole)) {
                    const numbers = values.map(Number);
                    const step = numbers.length > 1 ? numbers[1] - numbers[0] : 0;
                    if (step >= 0 && numbers.every((value, k) => value === numbers[0] + step * k) && numbers.every(Number.isSafeInteger)) {
                        text += step === 0 ? values[0] : step === 1 ? `(${numbers[0]} + ${index})` : `(${numbers[0]} + ${step} * ${index})`;
                        continue;
                    }
                    text += `${table('std::size_t', values)}[${index}]`;
                } else {
                    text += `${table('double', values)}[${index}]`;
                }
                continue;
            }
            // A string: what all have in common at its ends stays; what differs, the middle, is a table of strings.
            // Differing prefixes (such as f"..." mixed with "..."), prefixes other than plain or Python f"...", and f-strings that differ inside
            // a {...} interpolation field cannot be put in a table safely: fall back to writing the members out one by one.
            const prefixToken = stringPrefix(values[0]);
            if (!values.every((value) => stringPrefix(value) === prefixToken)) return null;
            if (prefixToken !== '' && (language !== 'python' || prefixToken !== 'f')) return null;
            const fString = language === 'python' && prefixToken === 'f';
            const quote = values[0][prefixToken.length];
            const inner = values.map((value) => value.slice(prefixToken.length + 1, -1));
            const { start, end } = commonEnds(inner, fString);
            const prefix = inner[0].slice(0, start);
            const suffix = inner[0].slice(inner[0].length - end);
            const middles = inner.map((value) => value.slice(start, value.length - end));
            if (fString && middles.some(hasInterpolation)) return null;
            const unbrace = (value) => (fString ? value.replace(/\{\{/g, '{').replace(/\}\}/g, '}') : value);
            const name = table('string', middles.map((middle) => `${quote}${unbrace(middle)}${quote}`));
            if (language === 'python') {
                text += fString ? `f${quote}${prefix}{${name}[${index}]}${suffix}${quote}` : `(${quote}${prefix}${quote} + ${name}[${index}] + ${quote}${suffix}${quote})`;
            } else {
                text += `(std::string("${prefix}") + ${name}[${index}] + "${suffix}")`;
            }
        }
        if (text.trim() !== '' || first[line].every((token) => token.kind === 'text')) body.push(text);
    }
    tableCount += tables.length;
    return { tables, body };
}

const indentOf = (line) => /^\s*/.exec(line)[0];

// The values of a table, a number of them to a line.
function tableLines(table, language, indent) {
    const perLine = table.type === 'string' ? 8 : 32;
    const rows = [];
    for (let start = 0; start < table.values.length; start += perLine) rows.push(table.values.slice(start, start + perLine).join(', ')); // i18n-ignore: values in the generated code
    if (language === 'python') {
        // A tuple of constants, made once when the code is compiled rather than at each call.
        return [`${indent}${table.name} = (`, ...rows.map((row) => `${indent}    ${row},`), `${indent})`];
    }
    const type = table.type === 'string' ? 'char* const' : table.type;
    return [`${indent}static const ${type} ${table.name}[${table.values.length}] = {`, ...rows.map((row, at) => `${indent}    ${row}${at < rows.length - 1 ? ',' : ''}`), `${indent}};`];
}

// `entries`, each { key, lines }: an entry with a key (the id of a relationship array) is a member of that array. Runs of at least `fewest`
// consecutive members of one array with lines of one shape are written as loops; any other member is written as it is, said in a comment.
export function loopedLines(entries, language, { fewest = 3 } = {}) {
    if (!entries.some((entry) => entry.key !== null && entry.key !== undefined)) return entries.flatMap((entry) => entry.lines);
    const lines = [];
    const comment = language === 'python' ? '#' : '//';
    let at = 0;
    while (at < entries.length) {
        const entry = entries[at];
        if (entry.key === null || entry.key === undefined || !entry.lines.length) {
            lines.push(...entry.lines);
            at += 1;
            continue;
        }
        const { tokenized, shape } = shapeOf(entry.lines, language);
        const run = [{ tokenized }];
        let next = at + 1;
        while (next < entries.length && entries[next].key === entry.key && entries[next].lines.length === entry.lines.length) {
            const candidate = shapeOf(entries[next].lines, language);
            if (candidate.shape !== shape) break;
            run.push({ tokenized: candidate.tokenized });
            next += 1;
        }
        const indent = indentOf(entry.lines[0]);
        const loop = run.length >= fewest ? loopOf(run, language) : null;
        if (!loop) {
            lines.push(`${indent}${comment} Relationship array ${entry.key}: ${run.length < fewest ? 'too few members alike here for a loop' : 'members that differ from one another'}, written out one by one.`); // i18n-ignore: a comment in the generated program, read in its source, not on screen
            for (let k = at; k < next; k += 1) lines.push(...entries[k].lines);
            at = next;
            continue;
        }
        lines.push(`${indent}${comment} Relationship array ${entry.key}: ${run.length} members, each as the line${loop.body.length > 1 ? 's' : ''} below with its own values.`); // i18n-ignore: a comment in the generated program, read in its source, not on screen
        for (const table of loop.tables) lines.push(...tableLines(table, language, indent));
        if (language === 'python') {
            lines.push(`${indent}for array_member in range(${run.length}):`); // i18n-ignore: code in the generated program
            lines.push(...loop.body.map((line) => `    ${line}`));
        } else {
            lines.push(`${indent}for (std::size_t arrayMember = 0; arrayMember < ${run.length}; ++arrayMember) {`);
            lines.push(...loop.body.map((line) => `    ${line}`));
            lines.push(`${indent}}`);
        }
        at = next;
    }
    return lines;
}
