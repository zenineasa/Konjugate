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

function collectExprSymbols(node, out = new Set()) {
    if (!Array.isArray(node)) {
        const text = String(node);
        if (text !== 'True' && text !== 'False' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) out.add(text);
        return out;
    }
    for (let i = 1; i < node.length; ++i) collectExprSymbols(node[i], out);
    return out;
}

function canonicalExpr(node, keyMap) {
    if (!Array.isArray(node)) {
        const text = String(node);
        return keyMap.get(text) ?? text;
    }
    return [node[0], ...node.slice(1).map((arg) => canonicalExpr(arg, keyMap))];
}

// Canonical key for a switching comparison reading at most one node's state(s) (Rec 20); returns null when two-ended or unkeyable.
export function oneEndedComparisonKey(comparison, left, right, symbols, model, fallbackNodeIndex = -1) {
    const used = collectExprSymbols(left);
    collectExprSymbols(right, used);
    const keyMap = new Map();
    const nodesUsed = new Set();
    const usedSymbols = [];
    for (const sym of used) {
        const info = symbols.get(sym);
        if (!info) return null;
        if (info.time) {
            keyMap.set(sym, `t:${info.time}`);
            usedSymbols.push([sym, { ...info }]);
            continue;
        }
        if (info.schedule !== undefined) {
            keyMap.set(sym, `sch:${info.schedule}:${info.scheduleTime}`);
            usedSymbols.push([sym, { ...info }]);
            continue;
        }
        if (info.globalIndex !== undefined) {
            const owner = model.stateOwnerNodeIndex?.[info.globalIndex];
            if (owner === undefined) return null;
            nodesUsed.add(owner);
            keyMap.set(sym, `s:${info.globalIndex}`);
            usedSymbols.push([sym, { ...info, text: `snapshot[${info.globalIndex}]` }]);
            continue;
        }
        const local = /^state\[(\d+)\]$/.exec(info.text ?? '');
        if (local && fallbackNodeIndex >= 0) {
            const state = model.nodePlans[fallbackNodeIndex]?.node.states[Number(local[1])];
            const globalIdx = state ? model.stateRecord.get(state.id)?.globalIndex : undefined;
            if (globalIdx === undefined) return null;
            nodesUsed.add(fallbackNodeIndex);
            keyMap.set(sym, `s:${globalIdx}`);
            usedSymbols.push([sym, { ...info, globalIndex: globalIdx, text: `snapshot[${globalIdx}]` }]);
            continue;
        }
        if (typeof info.text === 'string') {
            keyMap.set(sym, `v:${info.text}`);
            usedSymbols.push([sym, { ...info }]);
            continue;
        }
        return null;
    }
    if (nodesUsed.size > 1) return null;
    const nodeIndex = nodesUsed.size === 1 ? [...nodesUsed][0] : fallbackNodeIndex;
    return {
        nodeIndex,
        symbols: new Map(usedSymbols),
        key: JSON.stringify([comparison, canonicalExpr(left, keyMap), canonicalExpr(right, keyMap)])
    };
}

// Inspects which array ends (`source`, `target`) or per-member parameters a template sub-expression actually references.
export function patternExpressionEnds(nodes, symbols) {
    const used = new Set();
    for (const n of nodes) collectExprSymbols(n, used);
    const ends = new Set();
    let perMember = false;
    for (const sym of used) {
        const info = symbols.get(sym);
        if (!info) continue;
        if (info.kind === 'nodeState') ends.add(info.end);
        else if (info.kind === 'perMemberParam') perMember = true;
    }
    return { ends, perMember, oneEnded: ends.size <= 1 && !perMember };
}

export function canonicalPatternComparison(comparison, left, right, symbols, activeEnd) {
    const keyMap = new Map();
    const used = collectExprSymbols(left);
    collectExprSymbols(right, used);
    for (const sym of used) {
        const info = symbols.get(sym);
        if (!info) continue;
        if (info.kind === 'nodeState') {
            const roleTag = info.end === activeEnd ? 'node' : info.end;
            keyMap.set(sym, `n:${roleTag}:${info.tableIndex}`);
        } else if (info.time) {
            keyMap.set(sym, `t:${info.time}`);
        } else if (info.schedule !== undefined) {
            keyMap.set(sym, `sch:${info.schedule}:${info.scheduleTime}`);
        } else {
            keyMap.set(sym, `v:${info.text}`);
        }
    }
    return JSON.stringify([comparison, canonicalExpr(left, keyMap), canonicalExpr(right, keyMap)]);
}

// Resolves a template's symbol map for C++/Python code inside a pattern loop (`u`, `pair.src`, `pair.dst`, `pair.member`, or fixed `state`).
// `memberVar` is the member's index in the array (its column values), `activeVar` its index among the members that run (a two-ended
// comparison's switching function, one for each of them): the loop's index over the active pairs.
export function patternSymbolTexts(symbols, language, { arrayIndex, vector = 'snapshot', endVars = { source: 'pair.src', target: 'pair.dst' }, memberVar = 'pair.member', activeVar = 'm', ownNode = null, time, doubleLiteral, prefix = null }) {
    const texts = new Map();
    const py = language === 'python';
    // `prefix`: the tables' names, where they are not the setup's (an array's program reads its own, at the file's scope).
    const arrPrefix = prefix ?? (py ? `arr_${arrayIndex}` : `arr${arrayIndex}`);
    for (const [key, value] of symbols) {
        if (value.time) {
            texts.set(key, py ? ({ start: 'step_time', algebraic: 'algebraic_time', reset: 'reset_time' }[time ?? value.time])
                : ({ start: 'stepTime', algebraic: 'algebraicTime', reset: 'resetTime' }[time ?? value.time]));
            continue;
        }
        if (value.schedule !== undefined) {
            const t = time ?? value.scheduleTime;
            const tn = py ? ({ start: 'step_time', algebraic: 'algebraic_time', reset: 'reset_time' }[t])
                : ({ start: 'stepTime', algebraic: 'algebraicTime', reset: 'resetTime' }[t]);
            texts.set(key, py ? `schedule_value(${value.schedule}, ${tn})` : `scheduleValue(${value.schedule}, ${tn})`);
            continue;
        }
        if (value.kind === 'nodeState') {
            const localIdx = ownNode && value.end === ownNode.end ? value.localByNode?.[ownNode.nodePos] : undefined;
            if (localIdx !== undefined) {
                texts.set(key, `state[${localIdx}]`);
            } else {
                const idxExpr = endVars[value.end];
                texts.set(key, `${vector}[${arrPrefix}_s_${value.tableIndex}[${idxExpr}]]`);
            }
            continue;
        }
        if (value.kind === 'perMemberParam') {
            texts.set(key, `${arrPrefix}_p_${value.colIndex}[${memberVar}]`);
            continue;
        }
        if (value.kind === 'latch') {
            const idxExpr = value.end === 'pair' ? `${value.baseFn} + ${activeVar}` : `${arrPrefix}_fn_${value.groupIndex}[${endVars[value.end]}]`;
            texts.set(key, `switching.latches[${idxExpr}]`);
            continue;
        }
        if (value.globalIndex !== undefined) {
            texts.set(key, `${vector}[${value.globalIndex}]`);
            continue;
        }
        texts.set(key, value.text ?? doubleLiteral(value.parameter?.value ?? 0));
    }
    return texts;
}

// Emits O(N) setup declarations (node-state tables, optional perMember columns, and optional runtime pair vector) for pattern arrays.
export function patternArraySetupLines(model, functions, language, indent, { needsPairsFn, doubleLiteral, pythonStringContents }) {
    const arrays = model.patternArrays ?? [];
    if (!arrays.length) return [];
    const lines = [];
    const py = language === 'python';
    const emitIntTable = (name, vals) => {
        const rows = [];
        for (let i = 0; i < vals.length; i += 32) rows.push(vals.slice(i, i + 32).join(', '));
        if (py) return [`${indent}${name} = (`, ...rows.map((r, idx) => `${indent}    ${r}${idx === rows.length - 1 && vals.length === 1 ? ',' : idx < rows.length - 1 ? ',' : ''}`), `${indent})`];
        return [`${indent}static const std::size_t ${name}[${vals.length}] = {`, ...rows.map((r, idx) => `${indent}    ${r}${idx < rows.length - 1 ? ',' : ''}`), `${indent}};`];
    };
    const emitDoubleTable = (name, vals) => {
        // A place that is no member (detached, or a hole) holds no value, and is never read: written 0.
        const textVals = vals.map((value) => doubleLiteral(value ?? 0));
        const rows = [];
        for (let i = 0; i < textVals.length; i += 32) rows.push(textVals.slice(i, i + 32).join(', '));
        if (py) return [`${indent}${name} = (`, ...rows.map((r, idx) => `${indent}    ${r}${idx === rows.length - 1 && vals.length === 1 ? ',' : idx < rows.length - 1 ? ',' : ''}`), `${indent})`];
        return [`${indent}static const double ${name}[${vals.length}] = {`, ...rows.map((r, idx) => `${indent}    ${r}${idx < rows.length - 1 ? ',' : ''}`), `${indent}};`];
    };
    arrays.forEach((arr, ai) => {
        // An array's program reads tables of its own, at the file's scope (codeExport.mjs, arrayProgramTableLines).
        if (!arr.resets.length && (!arr.hasEquation || arr.equationTemplate?.program)) return;
        const p = py ? `arr_${ai}` : `arr${ai}`;
        const cmt = py ? '#' : '//';
        lines.push(`${indent}${cmt} Relationship array ${arr.id}: ${arr.activeCount} members, generated from ${arr.pattern}(${arr.nodes.length} nodes).`); // i18n-ignore: written into the exported code
        arr.stateTables.forEach((tbl, ti) => lines.push(...emitIntTable(`${p}_s_${ti}`, tbl.map((x) => (x < 0 ? 0 : x)))));
        // A column an FMU keeps (each member's own parameter, an FMI variable a host sets) is read where the FMU holds it.
        arr.perMemberColumns.forEach((col, ci) => lines.push(...(col.own && !py
            ? [`${indent}const double* const ${p}_p_${ci} = ${col.own.storage}.data();`]
            : emitDoubleTable(`${p}_p_${ci}`, col.values))));
        if (arr.perMemberNames) {
            const quoted = arr.perMemberNames.map((n) => (py ? `"${pythonStringContents(n)}"` : `"${n.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`));
            const rows = [];
            for (let i = 0; i < quoted.length; i += 8) rows.push(quoted.slice(i, i + 8).join(', '));
            if (py) lines.push(`${indent}${p}_names = (`, ...rows.map((r, idx) => `${indent}    ${r}${idx === rows.length - 1 && quoted.length === 1 ? ',' : idx < rows.length - 1 ? ',' : ''}`), `${indent})`);
            else lines.push(`${indent}static const char* const ${p}_names[${quoted.length}] = {`, ...rows.map((r, idx) => `${indent}    ${r}${idx < rows.length - 1 ? ',' : ''}`), `${indent}};`);
        }
        const fnGroups = (functions?.patternGroups ?? []).filter((g) => g.arrayIndex === ai && g.kind === 'sharedNode');
        fnGroups.forEach((g) => {
            lines.push(...emitIntTable(`${p}_fn_${g.groupIndex}`, g.nodeFnByNode));
        });
        const needPairs = needsPairsFn(arr, ai);
        if (!needPairs) return;
        // A list of pairs whose members go by their number (arrayMemberName) keeps each pair's member index for naming it in a message.
        const namedByNumber = arr.pattern === 'pairs' && !('name' in arr.rawDefinition) && !arr.perMemberNames;
        const needMember = arr.perMemberColumns.length > 0 || Boolean(arr.perMemberNames) || arr.hasTwoEndedSwitching || namedByNumber;
        const hasDisabled = !arr.allEnabled;
        const hasDetached = arr.detachedIndices.length > 0;
        if (hasDisabled) {
            const en = arr.nodes.map((n) => (n.enabled ? (py ? 'True' : '1') : (py ? 'False' : '0')));
            if (py) lines.push(`${indent}${p}_enabled = (${en.join(', ')}${en.length === 1 ? ',' : ''})`);
            else lines.push(`${indent}static const unsigned char ${p}_enabled[${en.length}] = { ${en.join(', ')} };`);
        }
        if (hasDetached) lines.push(...emitIntTable(`${p}_detached`, arr.detachedIndices));
        const nLen = arr.nodes.length;
        const jStart = arr.ordered ? '0' : (py ? '_i + 1' : 'i + 1');
        if (arr.pairTable) {
            // A list of pairs: its table of places, a pair with a hole (both places the node count) skipped with its index counted.
            const places = arr.pairTable.flatMap((pair) => (pair ? pair : [nLen, nLen]));
            lines.push(...emitIntTable(`${p}_pairTable`, places));
            const count = arr.pairTable.length;
            if (py) {
                lines.push(`${indent}${p}_pairs = []`);
                if (hasDetached) lines.push(`${indent}_det_pos = 0`);
                lines.push(`${indent}for _m in range(${count}):`, `${indent}    _i = ${p}_pairTable[2 * _m]`, `${indent}    _j = ${p}_pairTable[2 * _m + 1]`); // i18n-ignore: written into the exported code
                if (hasDetached) {
                    lines.push(`${indent}    if _det_pos < ${arr.detachedIndices.length} and ${p}_detached[_det_pos] == _m:`, `${indent}        _det_pos += 1`, `${indent}        continue`); // i18n-ignore: written into the exported code
                }
                lines.push(`${indent}    if _i == ${nLen}:`, `${indent}        continue`);
                if (hasDisabled) lines.push(`${indent}    if not ${p}_enabled[_i] or not ${p}_enabled[_j]:`, `${indent}        continue`); // i18n-ignore: written into the exported code
                lines.push(`${indent}    ${p}_pairs.append((_i, _j${needMember ? ', _m' : ''}))`);
            } else {
                lines.push(
                    `${indent}struct ArrPair${ai} { std::size_t src; std::size_t dst;${needMember ? ' std::size_t member;' : ''} };`,
                    `${indent}static const std::vector<ArrPair${ai}> ${p}_pairs = [] {`,
                    `${indent}    std::vector<ArrPair${ai}> pairs;`,
                    `${indent}    pairs.reserve(${arr.activeCount});`,
                    ...(hasDetached ? [`${indent}    std::size_t detPos = 0;`] : []),
                    `${indent}    for (std::size_t m = 0; m < ${count}; ++m) {`,
                    `${indent}        const std::size_t i = ${p}_pairTable[2 * m], j = ${p}_pairTable[2 * m + 1];`,
                    ...(hasDetached ? [`${indent}        if (detPos < ${arr.detachedIndices.length} && ${p}_detached[detPos] == m) { ++detPos; continue; }`] : []),
                    `${indent}        if (i == ${nLen}) continue;`,
                    ...(hasDisabled ? [`${indent}        if (!${p}_enabled[i] || !${p}_enabled[j]) continue;`] : []),
                    `${indent}        pairs.push_back({ i, j${needMember ? ', m' : ''} });`,
                    `${indent}    }`,
                    `${indent}    return pairs;`,
                    `${indent}}();`
                );
            }
            return;
        }
        if (py) {
            lines.push(`${indent}${p}_pairs = []`);
            if (hasDetached || hasDisabled || needMember) lines.push(`${indent}_member_idx = 0`);
            if (hasDetached) lines.push(`${indent}_det_pos = 0`);
            lines.push(`${indent}for _i in range(${nLen}):`); // i18n-ignore: written into the exported code
            lines.push(`${indent}    for _j in range(${jStart}, ${nLen}):`); // i18n-ignore: written into the exported code
            if (arr.ordered) lines.push(`${indent}        if _i == _j:`, `${indent}            continue`);
            if (hasDetached) {
                lines.push(`${indent}        if _det_pos < ${arr.detachedIndices.length} and ${p}_detached[_det_pos] == _member_idx:`, // i18n-ignore: written into the exported code
                    `${indent}            _det_pos += 1`, `${indent}            _member_idx += 1`, `${indent}            continue`);
            }
            if (hasDisabled) {
                lines.push(`${indent}        if not ${p}_enabled[_i] or not ${p}_enabled[_j]:`, // i18n-ignore: written into the exported code
                    ...(needMember || hasDetached ? [`${indent}            _member_idx += 1`] : []),
                    `${indent}            continue`);
            }
            lines.push(`${indent}        ${p}_pairs.append((_i, _j${needMember ? ', _member_idx' : ''}))`);
            if (hasDetached || hasDisabled || needMember) lines.push(`${indent}        _member_idx += 1`);
        } else {
            lines.push(
                `${indent}struct ArrPair${ai} { std::size_t src; std::size_t dst;${needMember ? ' std::size_t member;' : ''} };`,
                `${indent}static const std::vector<ArrPair${ai}> ${p}_pairs = [] {`,
                `${indent}    std::vector<ArrPair${ai}> pairs;`,
                `${indent}    pairs.reserve(${arr.activeCount});`,
                ...(hasDetached || hasDisabled || needMember ? [`${indent}    std::size_t memberIndex = 0;`] : []),
                ...(hasDetached ? [`${indent}    std::size_t detPos = 0;`] : []),
                `${indent}    for (std::size_t i = 0; i < ${nLen}; ++i) {`,
                `${indent}        for (std::size_t j = ${jStart}; j < ${nLen}; ++j) {`,
                ...(arr.ordered ? [`${indent}            if (i == j) continue;`] : []),
                ...(hasDetached ? [
                    `${indent}            if (detPos < ${arr.detachedIndices.length} && ${p}_detached[detPos] == memberIndex) {`,
                    `${indent}                ++detPos; ++memberIndex; continue;`,
                    `${indent}            }`
                ] : []),
                ...(hasDisabled ? [
                    `${indent}            if (!${p}_enabled[i] || !${p}_enabled[j]) {${needMember || hasDetached ? ' ++memberIndex;' : ''} continue; }`
                ] : []),
                `${indent}            pairs.push_back({ i, j${needMember ? ', memberIndex' : ''} });`,
                ...(hasDetached || hasDisabled || needMember ? [`${indent}            ++memberIndex;`] : []),
                `${indent}        }`,
                `${indent}    }`,
                `${indent}    return pairs;`,
                `${indent}}();`
            );
        }
    });
    return lines;
}

// Emits loop(s) over partner nodes for one pattern-array equation contribution on `ownPlan`, using only shared O(N) state tables.
export function emitPatternContribution(contribution, language, { emitExpr, operators, doubleLiteral }) {
    const { arrayPlan, arrayIndex, nodePos, mathJson, symbols, outputLocalIndex, outputRole, ordered, directionality } = contribution.patternLoop;
    const py = language === 'python';
    const nLen = arrayPlan.nodes.length;
    if (arrayPlan.nodeMembers) return emitListedPairsContribution(contribution, language, { emitExpr, operators, doubleLiteral });
    const ranges = [];
    if (!ordered) {
        if (directionality === 'directed') {
            if (outputRole === 'target' && nodePos > 0) ranges.push({ start: 0, end: nodePos, skipSelf: false, ownEnd: 'target', otherEnd: 'source', negate: false });
            else if (outputRole === 'source' && nodePos + 1 < nLen) ranges.push({ start: nodePos + 1, end: nLen, skipSelf: false, ownEnd: 'source', otherEnd: 'target', negate: false });
        } else {
            if (nodePos > 0) ranges.push({ start: 0, end: nodePos, skipSelf: false, ownEnd: 'target', otherEnd: 'source', negate: outputRole === 'source' });
            if (nodePos + 1 < nLen) ranges.push({ start: nodePos + 1, end: nLen, skipSelf: false, ownEnd: 'source', otherEnd: 'target', negate: outputRole === 'target' });
        }
    } else {
        if (directionality === 'directed') {
            ranges.push({ start: 0, end: nLen, skipSelf: true, ownEnd: outputRole, otherEnd: outputRole === 'target' ? 'source' : 'target', negate: false });
        } else {
            if (nodePos > 0) ranges.push({ start: 0, end: nodePos, skipSelf: false, ownEnd: 'target', otherEnd: 'source', negate: outputRole === 'source' });
            ranges.push({ start: 0, end: nLen, skipSelf: true, ownEnd: 'source', otherEnd: 'target', negate: outputRole === 'target' });
            if (nodePos + 1 < nLen) ranges.push({ start: nodePos + 1, end: nLen, skipSelf: false, ownEnd: 'target', otherEnd: 'source', negate: outputRole === 'source' });
        }
    }
    const out = [];
    const loopVar = py ? 'array_member' : 'arrayMember';
    for (const r of ranges) {
        const cond = (a, b, tVal, fVal) => (py ? `(${tVal} if ${a} < ${b} else ${fVal})` : `(${a} < ${b} ? ${tVal} : ${fVal})`);
        const pairIndexExpr = ordered
            ? (r.ownEnd === 'source'
                ? `(${nodePos} * ${nLen - 1} + ${cond(loopVar, nodePos, loopVar, `${loopVar} - 1`)})`
                : `(${loopVar} * ${nLen - 1} + ${cond(nodePos, loopVar, nodePos, `${nodePos} - 1`)})`)
            : (r.ownEnd === 'target'
                ? `(${loopVar} * ${nLen} - (${loopVar} * (${loopVar} + 1)) ${py ? '//' : '/'} 2 + (${nodePos} - ${loopVar} - 1))`
                : `(${nodePos} * ${nLen} - (${nodePos} * (${nodePos} + 1)) ${py ? '//' : '/'} 2 + (${loopVar} - ${nodePos} - 1))`);
        const endVars = { [r.ownEnd]: String(nodePos), [r.otherEnd]: loopVar };
        const texts = patternSymbolTexts(symbols, language, {
            arrayIndex, vector: 'snapshot', endVars, memberVar: pairIndexExpr, activeVar: pairIndexExpr,
            ownNode: { end: r.ownEnd, nodePos }, time: 'start', doubleLiteral
        });
        const expr = emitExpr(mathJson, texts, operators);
        const signed = r.negate ? `-(${expr})` : expr;
        if (py) {
            out.push(`        for ${loopVar} in range(${r.start}, ${r.end}):`);
            if (r.skipSelf) out.push(`            if ${loopVar} == ${nodePos}:`, '                continue');
            out.push(`            contribution_value = ${signed}`);
            out.push('            if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")');
            out.push(`            derivative[${outputLocalIndex}] += contribution_value`);
        } else {
            out.push(`            for (std::size_t ${loopVar} = ${r.start}; ${loopVar} < ${r.end}; ++${loopVar}) {`);
            if (r.skipSelf) out.push(`                if (${loopVar} == ${nodePos}) continue;`);
            out.push(`                const double contributionValue = ${signed};`);
            out.push('                if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");');
            out.push(`                derivative[${outputLocalIndex}] += contributionValue;`);
            out.push('            }');
        }
    }
    return out;
}

// A node's term from an array of a list of pairs: the node's own members, in the pattern's order, from a table of [the other end's place,
// the member's index, its index among the active members, 1 when the node is the target], each read as the expanded export reads its member.
function emitListedPairsContribution(contribution, language, { emitExpr, operators, doubleLiteral }) {
    const { arrayPlan, arrayIndex, nodePos, mathJson, symbols, outputLocalIndex, outputRole, directionality } = contribution.patternLoop;
    const py = language === 'python';
    const entries = arrayPlan.nodeMembers[nodePos].filter(([, , , isTarget]) => directionality !== 'directed' || (isTarget ? 'target' : 'source') === outputRole);
    if (!entries.length) return [];
    const name = py ? `arr_${arrayIndex}_node_${nodePos}` : `arr${arrayIndex}Node${nodePos}`;
    const flat = entries.flat();
    const rows = [];
    for (let at = 0; at < flat.length; at += 32) rows.push(flat.slice(at, at + 32).join(', ')); // i18n-ignore: values in the generated code
    const k = py ? 'array_member' : 'arrayMember';
    const field = (index) => `${name}[4 * ${k} + ${index}]`;
    const value = (ownEnd) => {
        const otherEnd = ownEnd === 'target' ? 'source' : 'target';
        const texts = patternSymbolTexts(symbols, language, {
            arrayIndex, vector: 'snapshot', endVars: { [ownEnd]: String(nodePos), [otherEnd]: field(0) }, memberVar: field(1), activeVar: field(2),
            ownNode: { end: ownEnd, nodePos }, time: 'start', doubleLiteral
        });
        const expr = emitExpr(mathJson, texts, operators);
        return ownEnd === outputRole ? expr : `-(${expr})`;
    };
    const roles = new Set(entries.map((entry) => entry[3]));
    const out = [];
    if (py) {
        out.push(`        ${name} = (`, ...rows.map((row) => `            ${row},`), '        )');
        out.push(`        for ${k} in range(${entries.length}):`);
        if (roles.size === 1) out.push(`            contribution_value = ${value([...roles][0] ? 'target' : 'source')}`);
        else out.push(`            contribution_value = ${value('target')} if ${field(3)} else ${value('source')}`);
        out.push('            if not math.isfinite(contribution_value): raise RuntimeError("A contribution produced a non-finite derivative.")');
        out.push(`            derivative[${outputLocalIndex}] += contribution_value`);
    } else {
        out.push(`            static const std::size_t ${name}[${flat.length}] = {`, ...rows.map((row, at) => `                ${row}${at < rows.length - 1 ? ',' : ''}`), '            };');
        out.push(`            for (std::size_t ${k} = 0; ${k} < ${entries.length}; ++${k}) {`);
        if (roles.size === 1) out.push(`                const double contributionValue = ${value([...roles][0] ? 'target' : 'source')};`);
        else out.push(`                const double contributionValue = ${field(3)} ? ${value('target')} : ${value('source')};`);
        out.push('                if (!std::isfinite(contributionValue)) throw std::runtime_error("A contribution produced a non-finite derivative.");');
        out.push(`                derivative[${outputLocalIndex}] += contributionValue;`);
        out.push('            }');
    }
    return out;
}
