/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's own reader of LaTeX formulas, in place of a general computer-algebra parser: it reads exactly the formulas the engine
// runs and nothing else, so no name a person gives a state or parameter can ever mean something of the reader's own. Its rules, and
// several thousand cases, are in tests/latexReader/spec.mjs. In short:
//   - A name in scope always means that name; otherwise e is Euler's number and \pi is π, and every other letter is a plain name.
//   - A run of letters is the name in scope when it is one; otherwise, when it is letters only and each letter is in scope, their
//     product; otherwise one unknown name. A run with digits is one name.
//   - What TeX shows is what is read: plain spaces are not there, braces show nothing, a sub- or superscript without braces is one
//     character. Where what shows and what was surely meant part (x^23 shows x²3), the reader asks rather than guesses.
//   - Nothing is simplified or reordered.
// readLatex never throws for any input: it returns { valid, mathJson, symbols, unknownSymbols, problems, errors }. Its problems are said
// in the language in use (src/i18n.mjs), in English where there is none, as in a worker.

import { joinList, t } from './i18n.mjs';
import { isEqualityTolerance } from './equalityTolerance.mjs';

const greekLetters = new Set(['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'varkappa',
    'lambda', 'mu', 'nu', 'xi', 'omicron', 'pi', 'varpi', 'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
    'digamma', 'Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda', 'Mu', 'Nu', 'Xi', 'Omicron', 'Pi', 'Rho',
    'Sigma', 'Tau', 'Upsilon', 'Phi', 'Chi', 'Psi', 'Omega', 'ell']);
const unicodeGreek = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda',
    μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi', ο: 'omicron', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'varsigma', τ: 'tau', υ: 'upsilon', φ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
    Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Υ: 'Upsilon', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega', '\u2126': 'Omega', ϕ: 'phi', ϑ: 'vartheta' };
// Unicode a person may paste, as the LaTeX it stands for.
const unicodeCommands = { '·': 'cdot', '⋅': 'cdot', '×': 'times', '÷': 'div', '≤': 'le', '≥': 'ge', '≠': 'ne', '∞': 'infty', '√': 'sqrt', '¬': 'lnot',
    '∧': 'land', '∨': 'lor', '±': 'pm', '∓': 'mp', '∫': 'int', '∑': 'sum', '∏': 'prod', '∂': 'partial', '∇': 'nabla', '≈': 'approx', '→': 'to', '∈': 'in',
    '↗': 'nearrow', '↘': 'searrow', '↕': 'updownarrow' };
const unicodeCharacters = { '−': '-', '–': '-', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ', ' ': ' ' };

// Commands written as names: their argument is a name, however it is styled.
const nameStyles = new Set(['mathrm', 'operatorname', 'mathit', 'mathbf', 'boldsymbol', 'bm', 'mathsf', 'mathtt', 'mathnormal', 'pmb']);
// Text commands: their argument is text, read raw.
const textCommands = new Set(['text', 'textrm', 'textit', 'textbf', 'textsf', 'texttt', 'textnormal', 'textup', 'mbox', 'hbox']);
const unsupportedStyles = new Set(['mathcal', 'mathbb', 'mathfrak', 'mathscr', 'cal', 'Bbb', 'mathds']);
// Old-style font switches inside braces: {\rm flow}.
const fontSwitches = new Set(['rm', 'it', 'bf', 'sf', 'tt', 'mit']);
const visibleSpaces = new Set([',', ';', ':', '!', ' ', 'quad', 'qquad', 'enspace', 'thinspace', 'medspace', 'thickspace', 'negthinspace', 'negmedspace',
    'negthickspace', 'enskip', 'quad', 'space', 'nobreakspace']);
const ignoredCommands = new Set(['displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'mathstrut', 'strut', 'nonumber', 'notag', 'relax', 'protect']);
const ignoredWithArgument = new Set(['label', 'tag', 'tag*', 'hspace', 'hspace*', 'vspace', 'vspace*', 'color', 'eqref']);

const explicitProducts = new Set(['cdot', 'times', 'ast', 'cdotp', '*']);
const relations = { '<': 'Less', '>': 'Greater', lt: 'Less', gt: 'Greater', le: 'LessEqual', leq: 'LessEqual', leqslant: 'LessEqual', ge: 'GreaterEqual',
    geq: 'GreaterEqual', geqslant: 'GreaterEqual', '=': 'Equal', ne: 'NotEqual', neq: 'NotEqual',
    // Crossings (docs/proposals/resetAtEvent.md, Addendum: crossing operators): read only where a reset's condition allows them.
    nearrow: 'RisesThrough', searrow: 'FallsThrough', updownarrow: 'Crosses' };
const crossingRelations = new Set(['RisesThrough', 'FallsThrough', 'Crosses']);
const crossingCommands = { RisesThrough: '\\nearrow', FallsThrough: '\\searrow', Crosses: '\\updownarrow' };
const unsupportedRelations = new Set(['approx', 'equiv', 'sim', 'simeq', 'cong', 'propto', 'leftarrow', 'rightarrow', 'to', 'Rightarrow', 'Leftarrow',
    'leftrightarrow', 'Leftrightarrow', 'implies', 'iff', 'mapsto', 'in', 'notin', 'subset', 'subseteq', 'supset', 'supseteq', 'coloneq', 'coloneqq',
    'gets', 'longrightarrow', 'Longrightarrow', 'll', 'gg', 'triangleq', 'doteq', 'asymp', 'perp', 'parallel', 'mid', 'vdash', 'models', 'ni', 'prec', 'succ',
    'preceq', 'succeq', 'lesssim', 'gtrsim', 'stackrel', 'questeq']);
const unsupportedOperators = new Set(['pm', 'mp', 'otimes', 'oplus', 'circ', 'cup', 'cap', 'wedge', 'vee', 'bmod', 'mod', 'pmod', 'star', 'dagger', 'ddagger',
    'setminus', 'backslash', 'odot', 'ominus', 'oslash', 'bullet', 'diamond', 'times*', 'wr', 'amalg', 'sqcup', 'sqcap', 'uplus', 'ltimes', 'rtimes', 'bowtie']);

// Functions, by how they are written; each is one operation the engine runs.
const functionCommands = { sin: 'Sin', cos: 'Cos', tan: 'Tan', arcsin: 'Arcsin', arccos: 'Arccos', arctan: 'Arctan', tanh: 'Tanh', sinh: 'Sinh', cosh: 'Cosh',
    sec: 'Sec', csc: 'Csc', cot: 'Cot', exp: 'Exp', ln: 'Ln', log: 'Log', lg: 'Lg', max: 'Max', min: 'Min', sgn: 'Sign',
    // Not commands of LaTeX itself, but unmistakable when someone writes them as one.
    arsinh: 'Arsinh', arcosh: 'Arcosh', artanh: 'Artanh', arcsinh: 'Arsinh', arccosh: 'Arcosh', arctanh: 'Artanh' };
const functionWords = { ...functionCommands, sqrt: 'Sqrt', abs: 'Abs', sign: 'Sign', erf: 'Erf', floor: 'Floor', ceil: 'Ceil', atan2: 'Arctan2', arctan2: 'Arctan2',
    lb: 'Lb', log10: 'Log10', mean: 'Mean', asinh: 'Arsinh', acosh: 'Arcosh', atanh: 'Artanh' };
const inverses = { Sin: 'Arcsin', Cos: 'Arccos', Tan: 'Arctan', Sinh: 'Arsinh', Cosh: 'Arcosh', Tanh: 'Artanh' };
// Function commands the engine does not run.
const unsupportedFunctions = new Set(['coth', 'sech', 'csch', 'arcsec', 'arccsc', 'arccot', 'det', 'dim', 'ker', 'arg',
    'gcd', 'lcm', 'deg', 'hom', 'Pr', 'sup', 'inf', 'liminf', 'limsup', 'injlim', 'projlim', 'erfc', 'Re', 'Im', 'tr', 'Tr', 'sech', 'median']);
const bigOperators = new Set(['int', 'iint', 'iiint', 'oint', 'sum', 'prod', 'coprod', 'lim', 'bigcup', 'bigcap', 'bigoplus', 'bigotimes', 'bigvee', 'bigwedge',
    'bigsqcup', 'smallint', 'dint', 'tint', 'idotsint']);
const unsupportedCommands = new Set(['partial', 'nabla', 'differentialD', 'imaginaryI', 'imaginaryJ', 'dot', 'ddot', 'dddot', 'bar', 'hat', 'tilde', 'vec',
    'overline', 'underline', 'widehat', 'widetilde', 'check', 'breve', 'acute', 'grave', 'mathring', 'overrightarrow', 'overleftarrow', 'prime', 'doubleprime',
    'ldots', 'cdots', 'dots', 'vdots', 'ddots', 'dotsb', 'dotsc', 'dotsm', 'langle', 'rangle', 'forall', 'exists', 'nexists', 'neg*', 'ce', 'underbrace',
    'overbrace', 'overset', 'underset', 'stackrel', 'cancel', 'cancelto', 'bcancel', 'xcancel', 'phantom', 'vphantom', 'hphantom', 'binom', 'tbinom', 'dbinom',
    'choose', 'atop', 'brace', 'brack', 'degree', 'circ', '%', 'aleph', 'emptyset', 'varnothing', 'hbar*', 'Vert', '|', 'lVert', 'rVert', 'angle', 'triangle',
    'top', 'bot', 'flat', 'sharp', 'natural', 'wp', 'Box', 'square', 'therefore', 'because', 'limits', 'nolimits', 'substack', 'sideset', 'mathop', 'mathbin',
    'mathrel', 'mathord', 'mathopen', 'mathclose', 'mathpunct', 'not', 'cr', 'hline', 'multicolumn', 'ket', 'bra', 'braket', 'pmb*', 'xrightarrow', 'xleftarrow',
    'iff', 'land*', 'lbrace*', 'hbar', 'imath', 'jmath', 'S', 'P', 'dag', 'ddag', 'pounds', 'surd*', 'infin', 'Reals', 'R', 'N', 'Z', 'C', 'Q', 'Complex']);
const constantNames = new Set(['hbar', 'imath', 'jmath']);
// Commands that are words in a subscript: v_{\max}, T_\infty.
const subscriptWords = new Set(['max', 'min', 'infty', 'sin', 'cos', 'tan', 'exp', 'ln', 'log', 'lim', 'sup', 'inf', 'det', 'deg', 'arg', 'dim', 'hbar', 'ell']);

// Brackets: opening token value -> closing token value.
const closers = { '(': ')', '[': ']', '{': '}', lbrace: 'rbrace', lbrack: 'rbrack', lparen: 'rparen', lgroup: 'rgroup' };
const delimiterNames = { '(': '(', ')': ')', '[': '[', ']': ']', '\\{': '{', '\\}': '}', '\\lbrace': '{', '\\rbrace': '}', '\\lbrack': '[', '\\rbrack': ']',
    '\\lparen': '(', '\\rparen': ')', '|': '|', '\\vert': '|', '\\lvert': '|', '\\rvert': '|', '\\lfloor': 'lfloor', '\\rfloor': 'rfloor', '\\lceil': 'lceil',
    '\\rceil': 'rceil', '.': '.', '\\langle': 'langle', '\\rangle': 'rangle', '\\|': '||', '\\Vert': '||', '\\lVert': '||', '\\rVert': '||', '\\lgroup': '(', '\\rgroup': ')' };
const sizeCommands = new Set(['big', 'Big', 'bigg', 'Bigg', 'bigl', 'Bigl', 'biggl', 'Biggl', 'bigr', 'Bigr', 'biggr', 'Biggr', 'bigm', 'Bigm', 'biggm', 'Biggm']);

const messages = {
    empty: () => t('formula.empty'),
    syntax: (detail) => detail ?? t('formula.unreadable'),
    unknown: (names) => t('formula.unknown', { count: names.length, names: joinList(names) }),
    unsupported: (detail) => detail,
    notFinite: (detail) => detail ?? t('formula.notFinite'),
    comparison: () => t('formula.comparison'),
    condition: () => t('formula.condition'),
    otherwise: () => t('formula.otherwise', { code: '\\text{otherwise}' }),
    equation: () => t('formula.equation'),
    ambiguous: (detail) => detail,
    placeholder: () => t('formula.placeholder')
};

class Problem extends Error {
    constructor(kind, detail) {
        super(detail ?? kind);
        this.kind = kind;
        this.detail = detail;
    }
}
const fail = (kind, detail) => { throw new Problem(kind, detail); };

// ---- Tokens -----------------------------------------------------------------------------------------------------------------------
// { type: 'command', value, start, end } for \name (value without the backslash, or the one character after it), { type: 'char' } for
// one character, { type: 'space' } for a space that shows, { type: 'text', value } for a text command's raw argument, { type: 'begin'
// | 'end', value } for environments. Plain spaces make no token, as in TeX.

function readBraced(source, index) {
    // From an opening brace at `index`: the raw text inside and the index after the closing brace, or null.
    if (source[index] !== '{') return null;
    let depth = 0;
    for (let at = index; at < source.length; at += 1) {
        if (source[at] === '\\') { at += 1; continue; }
        if (source[at] === '{') depth += 1;
        else if (source[at] === '}') {
            depth -= 1;
            if (depth === 0) return { text: source.slice(index + 1, at), next: at + 1 };
        }
    }
    return null;
}

function skipBlank(source, index) {
    while (index < source.length && /\s/.test(source[index])) index += 1;
    return index;
}

function tokenize(source) {
    const tokens = [];
    let index = 0;
    const push = (token) => tokens.push(token);
    while (index < source.length) {
        let character = source[index];
        if (unicodeCharacters[character] !== undefined) character = unicodeCharacters[character];
        const start = index;
        if (/\s/.test(character)) { index += 1; continue; }
        if (character === '~') { push({ type: 'space', start, end: index + 1 }); index += 1; continue; }
        if (character === '%') fail('syntax', t('formula.percent'));
        if (character === '$' || character === '#' || character === '\0') fail('syntax', t('formula.cannotRead', { character: character === '\0' ? 'NUL' : character }));
        if (unicodeGreek[character]) { push({ type: 'command', value: unicodeGreek[character], start, end: index + 1 }); index += 1; continue; }
        if (unicodeCommands[character]) { push({ type: 'command', value: unicodeCommands[character], start, end: index + 1 }); index += 1; continue; }
        if (character === '²' || character === '³') {
            push({ type: 'char', value: '^', start, end: index + 1 });
            push({ type: 'char', value: character === '²' ? '2' : '3', start, end: index + 1 });
            index += 1;
            continue;
        }
        if (character === '.' && source[index + 1] === '.' && source[index + 2] === '.') { push({ type: 'command', value: 'ldots', start, end: index + 3 }); index += 3; continue; }
        if (character !== '\\') {
            if (character.charCodeAt(0) > 127 && !/[A-Za-z]/.test(character)) fail('syntax', t('formula.cannotRead', { character }));
            push({ type: 'char', value: character, start, end: index + 1 });
            index += 1;
            continue;
        }
        // A command.
        const letters = /^[A-Za-z]+\*?/.exec(source.slice(index + 1));
        let name;
        if (letters) {
            name = letters[0];
            index += 1 + name.length;
        } else if (index + 1 < source.length) {
            name = source[index + 1];
            index += 2;
        } else {
            // "x\ " trimmed: a space that showed.
            push({ type: 'space', start, end: index + 1 });
            index += 1;
            continue;
        }
        if (visibleSpaces.has(name) || name === '~') { push({ type: 'space', start, end: index }); continue; }
        if (ignoredCommands.has(name)) continue;
        if (ignoredWithArgument.has(name)) {
            const argument = readBraced(source, skipBlank(source, index));
            if (!argument) fail('syntax', t('formula.needsArgumentInBraces', { command: `\\${name}` }));
            index = argument.next;
            if (name.startsWith('hspace') || name.startsWith('vspace')) push({ type: 'space', start, end: index });
            continue;
        }
        if (name === 'textcolor') {
            const colour = readBraced(source, skipBlank(source, index));
            if (!colour) fail('syntax', t('formula.textcolor'));
            index = colour.next;
            continue;
        }
        if (textCommands.has(name)) {
            const argument = readBraced(source, skipBlank(source, index));
            if (!argument) fail('syntax', t('formula.needsTextInBraces', { command: `\\${name}` }));
            push({ type: 'text', value: argument.text, start, end: argument.next });
            index = argument.next;
            continue;
        }
        if (name === 'begin' || name === 'end') {
            const argument = readBraced(source, skipBlank(source, index));
            if (!argument) fail('syntax', t('formula.needsEnvironment', { command: `\\${name}` }));
            push({ type: name, value: argument.text.trim(), start, end: argument.next });
            index = argument.next;
            if (name === 'begin' && argument.text.trim() === 'array') {
                // The column specification is not part of the formula.
                const columns = readBraced(source, skipBlank(source, index));
                if (columns) index = columns.next;
            }
            continue;
        }
        if (name === 'placeholder') {
            const argument = readBraced(source, skipBlank(source, index));
            if (argument) index = argument.next;
            push({ type: 'placeholder', start, end: index });
            continue;
        }
        push({ type: 'command', value: name, start, end: index });
    }
    // {} written as a spacer after a name or a closing bracket (w{}_{ij}, m_0{}^2) holds nothing.
    for (let index = tokens.length - 2; index >= 1; index -= 1) {
        const [open, close, before] = [tokens[index], tokens[index + 1], tokens[index - 1]];
        if (open.type === 'char' && open.value === '{' && close.type === 'char' && close.value === '}'
            && ((before.type === 'char' && /[A-Za-z0-9)\]}]/.test(before.value)) || (before.type === 'command' && greekLetters.has(before.value)))) tokens.splice(index, 2);
    }
    return tokens;
}

// The formula without what surrounds it: math delimiters, and punctuation ending a sentence.
// Returns { text, offset }: what is left, and where in the source it starts.
function unwrap(source) {
    let start = 0;
    let end = source.length;
    const trim = () => {
        while (start < end && /\s/.test(source[start])) start += 1;
        while (end > start && /\s/.test(source[end - 1])) end -= 1;
    };
    trim();
    for (const [open, close] of [['$$', '$$'], ['$', '$'], ['\\(', '\\)'], ['\\[', '\\]']]) {
        if (source.startsWith(open, start) && source.slice(start, end).endsWith(close) && end - start >= open.length + close.length) {
            start += open.length;
            end -= close.length;
            trim();
            break;
        }
    }
    const equation = /^\\begin\{(equation\*?|displaymath)\}([\s\S]*)\\end\{\1\}$/.exec(source.slice(start, end));
    if (equation) {
        start += equation[0].indexOf(equation[2], `\\begin{${equation[1]}}`.length);
        end = start + equation[2].length;
        trim();
    }
    return { text: source.slice(start, end), offset: start };
}

// ---- Absolute value bars --------------------------------------------------------------------------------------------------------
// A bare | opens or closes by where it stands. Each bracket group's bars are tried both ways; one consistent reading is taken, none is a
// syntax problem, and more than one (|a|b|c|) is ambiguous.

function markBars(tokens) {
    const opening = new Set(['(', '[', '{']);
    const closing = new Set([')', ']', '}']);
    const groups = [[]];
    const stack = [groups[0]];
    const isBar = (token) => (token.type === 'char' && token.value === '|') || (token.type === 'command' && token.value === 'vert');
    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index];
        const previous = tokens[index - 1];
        const sized = previous && previous.type === 'command' && (previous.value === 'left' || previous.value === 'right' || sizeCommands.has(previous.value));
        if (token.type === 'char' && opening.has(token.value) && !sized) { const group = []; groups.push(group); stack.push(group); continue; }
        if (token.type === 'command' && (token.value === '{' || token.value === 'lbrace' || token.value === 'lbrack')) { const group = []; groups.push(group); stack.push(group); continue; }
        if (token.type === 'begin') { const group = []; groups.push(group); stack.push(group); continue; }
        if ((token.type === 'char' && closing.has(token.value) && !sized) || (token.type === 'command' && (token.value === '}' || token.value === 'rbrace' || token.value === 'rbrack')) || token.type === 'end') {
            if (stack.length > 1) stack.pop();
            continue;
        }
        if (token.type === 'command' && token.value === 'left') {
            // \left( ... \right) is a group of its own.
            const group = []; groups.push(group); stack.push(group);
            continue;
        }
        if (token.type === 'command' && token.value === 'right') { if (stack.length > 1) stack.pop(); continue; }
        if (isBar(token) && !sized) stack.at(-1).push(index);
    }
    const startsOperand = (token) => token && !(token.type === 'char' && '*/=<>,^_)]}&'.includes(token.value)) && token.type !== 'end'
        && !(token.type === 'command' && (explicitProducts.has(token.value) || relations[token.value] || token.value === 'right' || token.value === '\\' || token.value === '}' || token.value === 'div'));
    const endsOperand = (token) => token && !(token.type === 'char' && '+-*/=<>,^_([{&'.includes(token.value)) && token.type !== 'begin'
        && !(token.type === 'command' && (explicitProducts.has(token.value) || relations[token.value] || token.value === 'left' || token.value === '\\'
            || token.value === '{' || token.value === 'div' || functionCommands[token.value] || token.value === 'frac' || token.value === 'sqrt'));
    for (const bars of groups) {
        if (!bars.length) continue;
        if (bars.length > 16) fail('syntax', t('formula.tooManyBars'));
        const readings = [];
        const choose = (position, depth, chosen) => {
            if (readings.length > 1) return;
            if (position === bars.length) { if (depth === 0) readings.push([...chosen]); return; }
            const index = bars[position];
            const before = tokens[index - 1];
            const after = tokens[index + 1];
            const afterBar = position > 0 && bars[position - 1] === index - 1 ? chosen[position - 1] : null;
            const canClose = depth > 0 && afterBar !== 'open' && (afterBar === 'close' || endsOperand(before));
            const canOpen = startsOperand(after) && !(after && after.type === 'char' && after.value === '|' && false);
            if (canOpen) { chosen.push('open'); choose(position + 1, depth + 1, chosen); chosen.pop(); }
            if (canClose) { chosen.push('close'); choose(position + 1, depth - 1, chosen); chosen.pop(); }
        };
        choose(0, 0, []);
        if (readings.length === 0) fail('syntax', t('formula.barsUnpaired'));
        if (readings.length > 1) fail('ambiguous', t('formula.barsAmbiguous'));
        bars.forEach((index, position) => { tokens[index].bar = readings[0][position]; });
    }
}

// ---- Reading ----------------------------------------------------------------------------------------------------------------------
// Each reading returns { json, type: 'number' | 'condition', literal (a number written plainly), flat (a product or sum that a
// neighbouring product or sum may take into its own), grouped }.

const number = (json, extra = {}) => ({ json, type: 'number', ...extra });
// The value of an expression of numbers alone (10^{-9}, 1.5\times10^{-6}), or NaN when it reads anything else.
function constantValue(json) {
    if (typeof json === 'number') return json;
    if (!Array.isArray(json)) return NaN;
    const [operator, ...operands] = json;
    const values = operands.map(constantValue);
    switch (operator) {
    case 'Add': return values.reduce((sum, value) => sum + value, 0);
    case 'Multiply': return values.reduce((product, value) => product * value, 1);
    case 'Divide': return values[0] / values[1];
    case 'Power': return values[0] ** values[1];
    case 'Negate': return -values[0];
    default: return NaN;
    }
}

class Reader {
    constructor(tokens, bound, { objective, crossings = false }) {
        this.tokens = tokens;
        this.index = 0;
        this.bound = bound;
        this.objective = objective;
        this.crossings = crossings;
        this.unknown = [];
        this.used = new Set();
        // Each name read, with the tokens it was read from ({ from, to }) where they are known.
        this.occurrences = [];
        // Each = and ≠ read, with the tokens of its operator and of its comparison ({ from, to } each), for the equation editor's
        // tolerance chip (docs/proposals/equalityTolerance.md); `offered` when it compares two sides only, which is when a
        // tolerance of its own may be set.
        this.comparisons = [];
    }

    // The index of the next token that is not a space.
    nextIndex() {
        let index = this.index;
        while (index < this.tokens.length && this.tokens[index].type === 'space') index += 1;
        return index;
    }

    peek(offset = 0) {
        // The next token, past spaces that show (which only part runs of letters and numbers).
        let index = this.index;
        let seen = 0;
        while (index < this.tokens.length) {
            if (this.tokens[index].type !== 'space') {
                if (seen === offset) return this.tokens[index];
                seen += 1;
            }
            index += 1;
        }
        return undefined;
    }

    rawPeek() { return this.tokens[this.index]; }

    next() {
        while (this.index < this.tokens.length && this.tokens[this.index].type === 'space') this.index += 1;
        return this.tokens[this.index++];
    }

    is(token, type, value) { return token != null && token.type === type && (value === undefined || token.value === value); }
    isChar(token, value) { return this.is(token, 'char', value); }
    isCommand(token, value) { return this.is(token, 'command', value); }

    // detail: the catalog's key for what to say when the character is not there.
    expectChar(value, detail) {
        const token = this.next();
        if (!this.isChar(token, value)) fail('syntax', detail ? t(detail) : t('formula.expected', { value }));
    }

    atEnd() { return this.peek() === undefined; }

    // ---- names
    // `at`: the tokens the name was read from, { from, to }, or null where they are not known.
    name(text, at = null) {
        this.occurrences.push({ name: text, at });
        if (this.bound.has(text)) { this.used.add(text); return text; }
        if (!this.unknown.includes(text)) this.unknown.push(text);
        return text;
    }

    // A run of letters and digits as written, with the subscript on its last character if any. `at`: the tokens of the run and its
    // subscript, one token to each character of the run.
    resolveRun(run, subscript, at = null) {
        const whole = subscript === null ? run : `${run}_${subscript}`;
        if (this.bound.has(whole)) return number(this.name(whole, at));
        if (run.length === 1 && subscript === null && run === 'e') return number(Math.E, { constant: 'e' });
        if (/^[A-Za-z]+$/.test(run) && run.length > 1) {
            const pieces = [...run];
            pieces[pieces.length - 1] = subscript === null ? pieces.at(-1) : `${pieces.at(-1)}_${subscript}`;
            const pieceAt = (index) => (at ? { from: at.from + index, ...(index === pieces.length - 1 ? { to: at.to, cut: at.cut } : { to: at.from + index + 1 }) } : null);
            if (pieces.every((piece) => this.bound.has(piece))) return number(['Multiply', ...pieces.map((piece, index) => this.name(piece, pieceAt(index)))], { flat: true, split: true });
        }
        return number(this.name(whole, at));
    }

    // ---- the levels, loosest first
    formula() {
        const first = this.peek();
        if (first === undefined) fail('empty');
        const result = this.overOrLogic(() => this.atEnd());
        if (!this.atEnd()) this.unexpected();
        return result;
    }

    unexpected() {
        const token = this.peek();
        if (token === undefined) fail('syntax', t('formula.endsTooSoon'));
        if (token.type === 'command') {
            if (unsupportedRelations.has(token.value)) fail('unsupported', t('formula.relationNotRun', { command: `\\${token.value}` }));
            if (unsupportedOperators.has(token.value)) fail('unsupported', t('formula.notOperation', { command: `\\${token.value}` }));
            if (token.value === '\\') fail('syntax', t('formula.newRow'));
            if (token.value === 'over') fail('syntax', t('formula.over', { code: '\\frac{…}{…}' }));
            fail('syntax', t('formula.cannotStand', { what: `\\${token.value}` }));
        }
        if (token.type === 'char' && token.value === ',') fail('syntax', t('formula.commaArguments'));
        if (token.type === 'char' && token.value === '&') fail('syntax', t('formula.ampersand'));
        if (token.type === 'char' && token.value === ':' && this.isChar(this.peek(1), '=')) fail('unsupported', t('formula.assign'));
        if (token.type === 'char' && token.value === '.') fail('syntax', t('formula.dotInNumber'));
        fail('syntax', t('formula.cannotStand', { what: token.value }));
    }

    // A group's contents, honouring \over (which divides everything before it in the group by everything after it).
    overOrLogic(atClose) {
        const numerator = this.or(atClose);
        if (this.isCommand(this.peek(), 'over')) {
            this.next();
            if (atClose()) fail('syntax', t('formula.overNeedsAfter'));
            const denominator = this.or(atClose);
            return number(['Divide', this.asNumber(numerator), this.asNumber(denominator)]);
        }
        for (const name of ['choose', 'atop', 'brace', 'brack']) {
            if (this.isCommand(this.peek(), name)) fail('unsupported', t('formula.notOperation', { command: `\\${name}` }));
        }
        return numerator;
    }

    isLogic(token, word) {
        const commands = { and: ['land', 'wedge'], or: ['lor', 'vee'], not: ['lnot', 'neg'] }[word];
        if (this.is(token, 'command') && commands.includes(token.value)) return true;
        return this.is(token, 'text') && token.value.trim() === word && (word === 'not' || token.value !== word || true);
    }

    or(atClose) {
        const operands = [this.and(atClose)];
        while (this.isLogic(this.peek(), 'or')) {
            this.next();
            operands.push(this.and(atClose));
        }
        if (operands.length === 1) return operands[0];
        return { json: ['Or', ...operands.map((operand) => this.asCondition(operand))], type: 'condition' };
    }

    and(atClose) {
        const operands = [this.not(atClose)];
        while (this.isLogic(this.peek(), 'and')) {
            this.next();
            operands.push(this.not(atClose));
        }
        if (operands.length === 1) return operands[0];
        return { json: ['And', ...operands.map((operand) => this.asCondition(operand))], type: 'condition' };
    }

    not(atClose) {
        if (this.isLogic(this.peek(), 'not')) {
            this.next();
            return { json: ['Not', this.asCondition(this.not(atClose))], type: 'condition' };
        }
        return this.relation(atClose);
    }

    relationOperator() {
        const token = this.peek();
        if (token === undefined) return null;
        if (token.type === 'char' && (token.value === '<' || token.value === '>' || token.value === '=' || token.value === '!')) {
            const following = this.peek(1);
            if ((token.value === '<' || token.value === '>' || token.value === '!') && this.isChar(following, '=')) {
                return { name: { '<': 'LessEqual', '>': 'GreaterEqual', '!': 'NotEqual' }[token.value], length: 2 };
            }
            if (token.value === '!') return null;
            return { name: relations[token.value], length: 1 };
        }
        if (token.type === 'command' && token.value === 'not' && this.isChar(this.peek(1), '=')) return { name: 'NotEqual', length: 2 };
        if (token.type === 'command' && token.value === 'overset') return this.toleranceRelation();
        const name = token.type === 'command' ? relations[token.value] : undefined;
        if (!name) return null;
        // A crossing is a reset's, where its condition says so; anywhere else it is not something an equation can run.
        if (crossingRelations.has(name) && !this.crossings) fail('unsupported', t('formula.relationNotRun', { command: crossingCommands[name] }));
        return { name, length: 1 };
    }

    // = or ≠ with a tolerance of its own, a \overset{\pm ε}{=} b or a \overset{\pm ε}{\neq} b (docs/proposals/equalityTolerance.md):
    // read here whole, so the operator takes no more tokens; ε is a number of at least 0, written as a number is (10^{-9}, 0.001).
    toleranceRelation() {
        this.next();
        if (!this.isChar(this.peek(), '{')) fail('syntax', t('formula.toleranceForm', { code: '\\overset{\\pm 10^{-9}}{=}' }));
        this.next();
        const plusMinus = this.peek();
        if (!(plusMinus?.type === 'command' && plusMinus.value === 'pm')) fail('syntax', t('formula.toleranceForm', { code: '\\overset{\\pm 10^{-9}}{=}' }));
        this.next();
        if (this.isChar(this.peek(), '}')) fail('syntax', t('formula.toleranceNumber', { code: '10^{-9}' }));
        const tolerance = constantValue(this.asNumber(this.sum(() => this.isChar(this.peek(), '}'))));
        this.expectChar('}', 'formula.braceNotClosed');
        if (!isEqualityTolerance(tolerance)) fail('syntax', t('formula.toleranceNumber', { code: '10^{-9}' }));
        if (!this.isChar(this.peek(), '{')) fail('syntax', t('formula.toleranceForm', { code: '\\overset{\\pm 10^{-9}}{=}' }));
        this.next();
        const sign = this.peek();
        let name = null;
        if (this.isChar(sign, '=')) { this.next(); name = 'Equal'; }
        else if (sign?.type === 'command' && (sign.value === 'ne' || sign.value === 'neq')) { this.next(); name = 'NotEqual'; }
        else if (sign?.type === 'command' && sign.value === 'not' && this.isChar(this.peek(1), '=')) { this.next(); this.next(); name = 'NotEqual'; }
        else if (this.isChar(sign, '!') && this.isChar(this.peek(1), '=')) { this.next(); this.next(); name = 'NotEqual'; }
        if (!name) fail('syntax', t('formula.toleranceForm', { code: '\\overset{\\pm 10^{-9}}{=}' }));
        this.expectChar('}', 'formula.braceNotClosed');
        return { name, length: 0, tolerance };
    }

    relation(atClose) {
        const start = this.nextIndex();
        const first = this.sum(atClose);
        const operands = [first];
        const names = [];
        const tolerances = [];
        const operators = [];
        for (;;) {
            const from = this.nextIndex();
            const operator = this.relationOperator();
            if (!operator) break;
            for (let count = 0; count < operator.length; count += 1) this.next();
            operators.push({ from, to: this.index });
            names.push(operator.name);
            tolerances.push(operator.tolerance);
            operands.push(this.sum(atClose));
        }
        if (!names.length) return first;
        const comparison = { from: start, to: this.index };
        names.forEach((name, index) => {
            if (name !== 'Equal' && name !== 'NotEqual') return;
            this.comparisons.push({ operator: operators[index], comparison, relation: name, tolerance: tolerances[index] ?? null, offered: names.length === 1,
                sides: names.length === 1 ? [this.asNumber(operands[0]), this.asNumber(operands[1])] : null });
        });
        // A tolerance belongs to one comparison of two sides.
        if (tolerances.some((tolerance) => tolerance !== undefined)) {
            if (names.length > 1) fail('syntax', t('formula.toleranceChain'));
            const name = names[0] === 'Equal' ? 'EqualWithin' : 'NotEqualWithin';
            return { json: [name, this.asNumber(operands[0]), this.asNumber(operands[1]), tolerances[0]], type: 'condition', relation: names[0] };
        }
        // A crossing compares two sides: a chain with one in it (0 ↗ x ↗ 1) says no one instant.
        if (names.length > 1 && names.some((name) => crossingRelations.has(name))) fail('syntax', t('formula.crossingChain'));
        const values = operands.map((operand) => this.asNumber(operand));
        if (names.every((name) => name === names[0]) && (names[0] !== 'NotEqual' || names.length === 1)) {
            return { json: [names[0], ...values], type: 'condition', relation: names[0] };
        }
        return { json: ['And', ...names.map((name, index) => [name, values[index], values[index + 1]])], type: 'condition', relation: 'mixed' };
    }

    // A sum: terms joined by + and -, a minus before a plain number making a negative number.
    sum(atClose) {
        const terms = [this.signed(atClose, true)];
        for (;;) {
            const token = this.peek();
            if (this.isChar(token, '+')) {
                this.next();
                if (this.isChar(this.peek(), '+')) fail('syntax', t('formula.twoPlus'));
                terms.push(this.signed(atClose, false));
            } else if (this.isChar(token, '-')) {
                this.next();
                if (this.isChar(this.peek(), '+')) fail('syntax', t('formula.plusAfterMinus'));
                terms.push(this.negate(this.signed(atClose, false)));
            } else break;
        }
        if (terms.length === 1) return terms[0];
        const json = ['Add'];
        for (const term of terms) json.push(this.asNumber(term));
        return number(json, { sum: true });
    }

    negate(term) {
        if (term.literal) return number(-term.json);
        return number(['Negate', this.asNumber(term)]);
    }

    signed(atClose, allowPlus) {
        const token = this.peek();
        if (this.isChar(token, '-')) {
            this.next();
            if (this.isChar(this.peek(), '+')) fail('syntax', t('formula.plusAfterMinus'));
            return this.negate(this.signed(atClose, false));
        }
        if (this.isChar(token, '+')) {
            if (!allowPlus) fail('syntax', t('formula.twoSigns'));
            this.next();
            return this.signed(atClose, false);
        }
        if (token === undefined || atClose()) fail('syntax', t('formula.operatorNothingAfter'));
        return this.term(atClose);
    }

    isExplicitProduct(token) {
        return (token?.type === 'command' && explicitProducts.has(token.value)) || this.isChar(token, '*');
    }

    isDivision(token) {
        return this.isChar(token, '/') || this.isCommand(token, 'div');
    }

    // Products and quotients written with \cdot, \times, / and \div, alike and from the left.
    term(atClose) {
        let left = this.product(atClose, false);
        for (;;) {
            const token = this.peek();
            const multiply = this.isExplicitProduct(token);
            const divide = this.isDivision(token);
            if (!multiply && !divide) break;
            this.next();
            const following = this.peek();
            if (following === undefined || atClose() || this.isExplicitProduct(following) || this.isDivision(following) || this.isChar(following, '+')) {
                fail('syntax', t('formula.operatorNothingAfter'));
            }
            let right;
            if (this.isChar(following, '-')) {
                this.next();
                right = this.negate(this.product(atClose, false));
            } else right = this.product(atClose, false);
            if (multiply && left.literal && !left.grouped && right.tenPower !== undefined && (token.value === 'times' || token.value === 'cdot' || token.value === '×' || token.value === '·')) {
                const value = Number(`${left.digits}e${right.tenPower}`);
                if (!Number.isFinite(value)) fail('notFinite', t('formula.tooLarge', { number: `${left.digits}×10^${right.tenPower}` }));
                left = number(value, { literal: true, digits: String(value) });
                continue;
            }
            if (multiply) {
                const json = left.flat && left.json[0] === 'Multiply' ? [...left.json] : ['Multiply', this.asNumber(left)];
                if (right.flat && right.json[0] === 'Multiply') json.push(...right.json.slice(1)); else json.push(this.asNumber(right));
                left = number(json, { flat: true });
            } else {
                left = number(['Divide', this.asNumber(left), this.asNumber(right)]);
            }
        }
        return left;
    }

    // Can this token begin a factor written side by side with the one before?
    startsFactor(token) {
        if (token === undefined) return false;
        if (token.type === 'char') {
            if (/[A-Za-z0-9.(\[]/.test(token.value)) return true;
            if (token.value === '|') return token.bar === 'open';
            if (token.value === '{') return true;
            return false;
        }
        if (token.type === 'text') {
            const word = token.value.trim();
            return !['and', 'or', 'not', 'if', 'otherwise', 'else'].includes(word);
        }
        if (token.type === 'begin') return true;
        if (token.type !== 'command') return false;
        const value = token.value;
        if (explicitProducts.has(value) || relations[value] || value === 'div' || value === 'over' || value === 'right' || value === '\\' || value === '}' || value === 'rbrace'
            || value === 'rbrack' || value === 'rparen' || value === 'rvert' || value === 'rfloor' || value === 'rceil' || value === 'land' || value === 'lor' || value === 'wedge'
            || value === 'vee' || value === 'lnot' || value === 'neg' || value === 'not' || value === 'choose' || value === 'atop' || unsupportedRelations.has(value) || unsupportedOperators.has(value)
            // \overset{\pm ε}{=}: an equality's tolerance, read as a relation (toleranceRelation).
            || value === 'overset') return false;
        if (value === 'vert') return token.bar === 'open';
        return true;
    }

    isFunctionHead(token) {
        if (token?.type !== 'command') return false;
        return Boolean(functionCommands[token.value]) || unsupportedFunctions.has(token.value) || ((token.value === 'operatorname' || token.value === 'mathrm') && false);
    }

    // Factors written side by side: 2x, 2\pi f, x(y+1). A function written without brackets takes the factors after it (stopAtFunction
    // ends its argument at the next function).
    product(atClose, stopAtFunction) {
        const factors = [this.postfix(atClose)];
        for (;;) {
            if (atClose()) break;
            const token = this.peek();
            if (!this.startsFactor(token)) break;
            if (stopAtFunction && this.isFunctionHead(token)) break;
            if (this.objective && this.integralEnds() > 0) break;
            const previous = factors.at(-1);
            const opensBracket = this.isChar(token, '(') || (this.isCommand(token, 'left') && this.isChar(this.peek(1), '('));
            const factor = this.postfix(atClose);
            if (opensBracket && previous.named && factor.grouped && (typeof factor.json === 'string' || typeof factor.json === 'number')) {
                fail('ambiguous', t('formula.nameBrackets'));
            }
            if (previous.literal && factor.literal && !factor.grouped && !previous.grouped) fail('syntax', t('formula.twoNumbers'));
            factors.push(factor);
        }
        if (factors.length === 1) return factors[0];
        const json = ['Multiply'];
        for (const factor of factors) {
            if (factor.flat && factor.json[0] === 'Multiply' && !factor.grouped) json.push(...factor.json.slice(1));
            else json.push(this.asNumber(factor));
        }
        return number(json, { flat: true });
    }

    // A sub- or superscript's argument: braces, or one character (x^2), or one command with its arguments (x^\frac12), or a minus and one
    // character (x^-1). A character of the same kind right after one character is ambiguous: x^23 shows x²3.
    scriptArgument(kind, { ofFunction = false } = {}) {
        const token = this.peek();
        if (token === undefined) fail('syntax', t(kind === '^' ? 'formula.superscriptNeedsAfter' : 'formula.subscriptNeedsAfter'));
        if (this.isChar(token, '{')) {
            this.next();
            if (this.isChar(this.peek(), '}')) fail('syntax', t(kind === '^' ? 'formula.emptySuperscript' : 'formula.emptySubscript'));
            if (kind === '^' && this.isCommand(this.peek(), 'circ') && this.isChar(this.peek(1), '}')) { this.next(); this.next(); return { degrees: true }; }
            const inside = this.overOrLogic(() => this.isChar(this.peek(), '}'));
            this.expectChar('}', 'formula.braceNotClosed');
            return { ...inside, grouped: true, braced: true };
        }
        if (this.isChar(token, '^') || this.isChar(token, '_') || this.isChar(token, '}')) fail('syntax', t(kind === '^' ? 'formula.superscriptNeedsAfter' : 'formula.subscriptNeedsAfter'));
        const one = () => {
            const first = this.rawPeek()?.type === 'space' ? this.peek() : this.rawPeek();
            if (first?.type === 'char' && /[0-9]/.test(first.value)) {
                this.next();
                let text = first.value;
                // The editor writes a typed decimal exponent without braces: x^0.5.
                if (kind === '^' && this.isChar(this.rawPeek(), '.') && /[0-9]/.test(this.tokens[this.index + 1]?.value ?? '')) {
                    this.next();
                    text += '.';
                    while (this.rawPeek()?.type === 'char' && /[0-9]/.test(this.rawPeek().value)) text += this.next().value;
                }
                if (!ofFunction && this.rawPeek()?.type === 'char' && /[0-9]/.test(this.rawPeek().value)) {
                    fail('ambiguous', t(kind === '^' ? 'formula.showsOnlySuperscript' : 'formula.showsOnlySubscript', { written: `${kind}${first.value}${this.rawPeek().value}`, shown: first.value, braced: `${kind}{${first.value}${this.rawPeek().value}}`, split: `${kind}{${first.value}}${this.rawPeek().value}` }));
                }
                return number(Number(text), { literal: true, digits: text });
            }
            if (first?.type === 'char' && /[A-Za-z]/.test(first.value)) {
                this.next();
                const at = { from: this.index - 1, to: this.index };
                if (!ofFunction && this.rawPeek()?.type === 'char' && /[A-Za-z]/.test(this.rawPeek().value) && this.rawPeek().start === first.end) {
                    fail('ambiguous', t(kind === '^' ? 'formula.showsOnlySuperscript' : 'formula.showsOnlySubscript', { written: `${kind}${first.value}${this.rawPeek().value}`, shown: first.value, braced: `${kind}{${first.value}${this.rawPeek().value}}`, split: `${kind}{${first.value}}${this.rawPeek().value}` }));
                }
                return { letter: first.value, at };
            }
            return null;
        };
        if (kind === '^' && this.isChar(token, '-')) {
            this.next();
            const single = one();
            if (single === null) fail('syntax', t('formula.superscriptMinus', { code: '^{-…}' }));
            if (single.letter) return number(['Negate', this.resolveRun(single.letter, null, single.at).json]);
            return number(-single.json, { literal: true });
        }
        const single = one();
        if (single !== null) return single;
        if (token.type === 'command' || token.type === 'text') {
            if (token.type === 'command' && (token.value === 'prime' || token.value === 'doubleprime')) fail('unsupported', t('formula.primeRate'));
            if (token.type === 'command' && token.value === 'circ') { this.next(); return { degrees: true }; }
            this.skipSpaces();
            const from = this.index;
            const value = this.atom(() => false, { script: true });
            return value.pieces && value.pieces.length > 1 ? value : { ...value, at: { from, to: this.index } };
        }
        fail('syntax', t(kind === '^' ? 'formula.superscriptStart' : 'formula.subscriptStart', { what: token.value }));
    }

    // A subscript as part of a name: one character, or in braces letters, digits, Greek letters and names written \mathrm{…}, never looked
    // up on its own (K_{p} is the name K_p, whatever p is).
    subscriptName() {
        this.skipSpaces();
        const token = this.rawPeek();
        if (token === undefined) fail('syntax', t('formula.subscriptNeedsAfter'));
        if (!this.isChar(token, '{')) {
            if (token.type === 'char' && /[A-Za-z0-9]/.test(token.value)) {
                this.index += 1;
                const after = this.rawPeek();
                if (after?.type === 'char' && /[A-Za-z0-9]/.test(after.value) && /[0-9]/.test(after.value) === /[0-9]/.test(token.value) && (/[0-9]/.test(token.value) || after.start === token.end)) {
                    fail('ambiguous', t('formula.showsOnlySubscript', { written: `_${token.value}${after.value}`, shown: token.value, braced: `_{${token.value}${after.value}}`, split: `_{${token.value}}${after.value}` }));
                }
                return token.value;
            }
            if (token.type === 'command' && (greekLetters.has(token.value) || subscriptWords.has(token.value))) { this.index += 1; return token.value; }
            if (token.type === 'command' && (nameStyles.has(token.value) || textCommands.has(token.value))) { const name = this.styledName(token.value); return name.nameText ?? name.digitsText; }
            if (token.type === 'text' && /^[A-Za-z0-9]+$/.test(token.value.trim())) { this.index += 1; return token.value.trim(); }
            fail('unsupported', t('formula.subscriptNotRun', { examples: 'x_1, T_{amb}' }));
        }
        this.index += 1;
        let text = '';
        let depth = 0;
        for (;;) {
            const inside = this.rawPeek();
            if (inside === undefined) fail('syntax', t('formula.braceNotClosed'));
            if (inside.type === 'space') { this.index += 1; continue; }
            if (this.isChar(inside, '}')) { this.index += 1; if (depth === 0) break; depth -= 1; continue; }
            if (inside.type === 'char' && /[A-Za-z0-9]/.test(inside.value)) { text += inside.value; this.index += 1; continue; }
            if (inside.type === 'command' && (greekLetters.has(inside.value) || subscriptWords.has(inside.value))) { text += inside.value; this.index += 1; continue; }
            if (inside.type === 'command' && (nameStyles.has(inside.value) || textCommands.has(inside.value))) { const name = this.styledName(inside.value); text += name.nameText ?? name.digitsText; continue; }
            if (this.isChar(inside, '_') && text.length) { text += '_'; this.index += 1; continue; }
            if (this.isChar(inside, '{')) { depth += 1; this.index += 1; continue; }
            if (inside.type === 'text' && /^[A-Za-z0-9]+$/.test(inside.value.trim())) { text += inside.value.trim(); this.index += 1; continue; }
            if (inside.type === 'placeholder') fail('placeholder');
            fail('unsupported', t('formula.subscriptExpression', { examples: 'x_1, T_{amb}' }));
        }
        if (!text.length) fail('syntax', t('formula.emptySubscript'));
        if (text.endsWith('_')) fail('syntax', t('formula.subscriptNeedsAfter'));
        return text;
    }

    // A factor and what is written after it: ^ and _ (once each, either order), and the primes and ! Konjugate does not run.
    postfix(atClose) {
        this.skipSpaces();
        const from = this.index;
        const base = this.atom(atClose);
        // The tokens of the base and its subscript; where a superscript stands between them (x^2_1), the subscript's apart (cut).
        let to = this.index;
        let cut = null;
        let superscript = null;
        let subscript = null;
        for (;;) {
            const token = this.rawPeek()?.type === 'space' ? null : this.rawPeek();
            if (this.isChar(token, '^')) {
                if (superscript !== null) fail('syntax', t('formula.twoSuperscripts', { nested: 'x^{a^b}', grouped: '(x^a)^b' }));
                this.next();
                if (this.isChar(this.peek(), '^')) fail('syntax', t('formula.twoCarets'));
                superscript = this.scriptArgument('^');
                if (superscript.letter) superscript = this.resolveRun(superscript.letter, null, superscript.at);
                if (superscript.degrees && this.isChar(this.rawPeek(), '^')) fail('syntax', t('formula.twoSuperscriptsShort'));
            } else if (this.isChar(token, '_')) {
                if (subscript !== null) fail('syntax', t('formula.twoSubscripts'));
                this.next();
                if (this.isChar(this.peek(), '_') || this.isChar(this.peek(), '^')) fail('syntax', t('formula.subscriptNeedsAfter'));
                const underscore = this.index - 1;
                if (base.run === undefined && base.nameText === undefined && base.greek === undefined) fail('unsupported', t('formula.onlyNameSubscript'));
                subscript = this.subscriptName();
                if (superscript === null) to = this.index;
                else cut = { from: underscore, to: this.index };
            } else if (this.isCommand(token, 'degree') || this.isCommand(token, '%')) {
                this.next();
                if (superscript !== null) fail('syntax', t(token.value === '%' ? 'formula.percentAfterSuperscript' : 'formula.degreeAfterSuperscript'));
                superscript = token.value === '%' ? { percent: true } : { degrees: true };
            } else if (this.isChar(token, "'")) {
                fail('unsupported', t('formula.primeRate'));
            } else if (this.isChar(token, '!')) {
                if (this.isChar(this.tokens[this.index + 1], '=')) break;
                fail('unsupported', t('formula.factorial'));
            } else break;
        }
        let value;
        const named = base.run !== undefined || base.nameText !== undefined || (base.greek !== undefined && base.greek !== 'pi');
        const at = cut ? { from, to, cut } : { from, to };
        if (base.run !== undefined) value = this.resolveRun(base.run, subscript, at);
        else if (base.nameText !== undefined && base.pieces && base.pieces.length > 1) {
            const pieces = [...base.pieces];
            const whole = subscript === null ? pieces.join('') : `${pieces.join('')}_${subscript}`;
            if (subscript !== null) pieces[pieces.length - 1] = `${pieces.at(-1)}_${subscript}`;
            if (this.bound.has(whole)) value = number(this.name(whole, at));
            else if (pieces.every((piece) => this.bound.has(piece))) value = number(['Multiply', ...pieces.map((piece) => this.name(piece))], { flat: true, split: true });
            else value = number(this.name(whole, at));
        } else if (base.nameText !== undefined) value = number(this.name(subscript === null ? base.nameText : `${base.nameText}_${subscript}`, at));
        else if (base.greek !== undefined) {
            const text = subscript === null ? base.greek : `${base.greek}_${subscript}`;
            if (text === 'pi' && !this.bound.has('pi')) value = number(Math.PI, { constant: 'pi' });
            else value = number(this.name(text, at));
        } else value = base;
        if (superscript === null) return named && typeof value.json === 'string' ? { ...value, named: true } : value;
        if (superscript.degrees) return number(['Multiply', this.asNumber(value), ['Divide', Math.PI, 180]]);
        if (superscript.percent) return number(['Divide', this.asNumber(value), 100]);
        const exponent = this.asNumber(superscript);
        if (value.constant === 'e' || value.constant === 'exponentialE') return number(['Exp', exponent]);
        if (value.literal && !value.grouped && value.digits === '10' && Number.isInteger(exponent) && (superscript.literal || superscript.braced)) {
            return number(['Power', 10, exponent], { tenPower: exponent });
        }
        if (value.split) {
            // The superscript sits on the last letter: xy^2 is x y².
            const factors = value.json.slice(1);
            return number(['Multiply', ...factors.slice(0, -1), ['Power', factors.at(-1), exponent]], { flat: true });
        }
        return number(['Power', this.asNumber(value), exponent], { named: named && typeof value.json === 'string' });
    }

    // ---- atoms
    skipSpaces() {
        while (this.index < this.tokens.length && this.tokens[this.index].type === 'space') this.index += 1;
    }

    atom(atClose, { script = false } = {}) {
        this.skipSpaces();
        const token = this.peek();
        if (token === undefined) fail('syntax', t('formula.endsTooSoon'));
        if (token.type === 'char') return this.charAtom(token, atClose, script);
        if (token.type === 'text') return this.textAtom(token);
        if (token.type === 'begin') return this.environment(token);
        if (token.type === 'end') fail('syntax', t('formula.endWithoutBegin', { code: `\\end{${token.value}}` }));
        if (token.type === 'placeholder') fail('placeholder');
        if (token.type === 'command') return this.commandAtom(token, atClose, script);
        fail('syntax');
    }

    charAtom(token, atClose, script) {
        const value = token.value;
        if (/[0-9.]/.test(value)) return this.numberLiteral();
        if (/[A-Za-z]/.test(value)) {
            if (script) { this.next(); return { run: value }; }
            return this.runAtom();
        }
        if (value === '(' || value === '[') return this.bracketGroup();
        if (value === '{') return this.braceGroup();
        if (value === '|') return this.barGroup();
        if (value === ')' || value === ']' || value === '}') fail('syntax', t('formula.noOpening', { bracket: value }));
        if (value === '\'') fail('unsupported', t('formula.prime'));
        if (value === '&') fail('syntax', t('formula.ampersand'));
        if (value === '^' || value === '_') fail('syntax', t(value === '^' ? 'formula.superscriptNeedsBefore' : 'formula.subscriptNeedsBefore'));
        if (value === '+' || value === '-' || value === '*' || value === '/') fail('syntax', t('formula.missingBeforeOperator'));
        if (value === '=' || value === '<' || value === '>') fail('syntax', t('formula.comparisonSides'));
        if (value === '!') fail('unsupported', t('formula.factorial'));
        if (value === ',') fail('syntax', t('formula.commaOnly'));
        fail('syntax', t('formula.cannotRead', { character: value }));
    }

    numberLiteral() {
        // Digits, a decimal point, digits; groups of three after a thin space (1\,000); an exponent written e-3 right after.
        let text = '';
        const digitAt = (index) => this.tokens[index]?.type === 'char' && /[0-9]/.test(this.tokens[index].value);
        while (this.index < this.tokens.length && this.tokens[this.index].type === 'char' && /[0-9]/.test(this.tokens[this.index].value)) text += this.tokens[this.index++].value;
        // Thin-space groups of exactly three digits.
        while (text.length && !text.includes('.') && this.tokens[this.index]?.type === 'space' && digitAt(this.index + 1) && digitAt(this.index + 2) && digitAt(this.index + 3) && !digitAt(this.index + 4)
            && this.tokens[this.index].end - this.tokens[this.index].start === 2) {
            this.index += 1;
            text += this.tokens[this.index].value + this.tokens[this.index + 1].value + this.tokens[this.index + 2].value;
            this.index += 3;
        }
        if (this.tokens[this.index]?.type === 'char' && this.tokens[this.index].value === '.') {
            if (digitAt(this.index + 1)) {
                text += '.';
                this.index += 1;
                while (digitAt(this.index)) text += this.tokens[this.index++].value;
            } else if (text.length) {
                // 5. is five; a sentence's full stop at the end of the formula is dropped before reading.
                this.index += 1;
            }
        }
        if (!text.length) fail('syntax', t('formula.dotInNumber'));
        if (this.isChar(this.tokens[this.index], '{') && this.isChar(this.tokens[this.index + 1], ',') && this.isChar(this.tokens[this.index + 2], '}') && digitAt(this.index + 3)) {
            fail('ambiguous', t('formula.decimalComma', { code: `${text}{,}…` }));
        }
        // e-notation, the characters touching: 1.5e-3, 2E5.
        const e = this.tokens[this.index];
        if (e?.type === 'char' && (e.value === 'e' || e.value === 'E') && e.start === this.tokens[this.index - 1].end) {
            let at = this.index + 1;
            let exponent = '';
            if (this.tokens[at]?.type === 'char' && (this.tokens[at].value === '-' || this.tokens[at].value === '+') && this.tokens[at].start === e.end) {
                exponent = this.tokens[at].value;
                at += 1;
            }
            if (digitAt(at) && this.tokens[at].start === this.tokens[at - 1].end) {
                while (digitAt(at) && this.tokens[at].start === this.tokens[at - 1].end) exponent += this.tokens[at++].value;
                this.index = at;
                text += `e${exponent}`;
            }
        }
        const value = Number(text);
        if (!Number.isFinite(value)) fail('notFinite', t('formula.tooLarge', { number: text }));
        return number(value, { literal: true, digits: text });
    }

    runAtom() {
        // Letters and digits written together (plain spaces between them are not there).
        let run = '';
        while (this.index < this.tokens.length && this.tokens[this.index].type === 'char' && /[A-Za-z0-9]/.test(this.tokens[this.index].value)) {
            if (this.objective && run.length && this.integralEndsAt(this.index) > 0) break;
            run += this.tokens[this.index++].value;
        }
        // A function's name, not in scope, followed by a bracket: abs(x), as the editor writes it.
        const word = functionWords[run];
        if (word && !this.bound.has(run) && this.opensArgument(this.peek())) return this.application(word, run, { needsBrackets: true });
        return { run };
    }

    opensArgument(token) {
        return this.isChar(token, '(') || this.isChar(token, '[') || this.isCommand(token, 'left') || (this.isCommand(token) && sizeCommands.has(token.value))
            || this.isCommand(token, 'lparen') || this.isCommand(token, 'lbrack') || this.isCommand(token, '{') || this.isCommand(token, 'lbrace');
    }

    textAtom(token) {
        const word = token.value.trim();
        this.next();
        if (/^[A-Za-z][A-Za-z0-9]*$/.test(word)) {
            if (['otherwise', 'else', 'if', 'and', 'or', 'not', 'for', 'when'].includes(word)) fail('syntax', t('formula.textInCases', { code: `\\text{${word}}` }));
            return { nameText: word };
        }
        if (/^[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9]+$/.test(word)) return { nameText: word };
        fail('unsupported', t('formula.textNotExpression', { word }));
    }

    // The name inside \mathrm{…} and its kin: letters and digits, perhaps with a subscript (\mathbf{F_{D}}), perhaps styled again;
    // digits alone are a number (\mathbf{0}).
    styledName(command) {
        this.next();
        const open = this.peek();
        if (this.isChar(open, '{')) {
            this.next();
            let text = '';
            let depth = 0;
            for (;;) {
                const token = this.rawPeek();
                if (token === undefined) fail('syntax', t('formula.braceNotClosed'));
                if (token.type === 'space') { this.index += 1; continue; }
                if (this.isChar(token, '}')) {
                    this.index += 1;
                    if (depth === 0) break;
                    depth -= 1;
                    continue;
                }
                if (this.isChar(token, '{')) { depth += 1; this.index += 1; continue; }
                if (token.type === 'char' && /[A-Za-z0-9_]/.test(token.value)) { text += token.value; this.index += 1; continue; }
                if (token.type === 'command' && (nameStyles.has(token.value) || textCommands.has(token.value))) {
                    const inner = this.styledName(token.value);
                    text += inner.nameText ?? inner.digitsText;
                    continue;
                }
                if (token.type === 'text' && /^[A-Za-z0-9]+$/.test(token.value.trim())) { text += token.value.trim(); this.index += 1; continue; }
                if (token.type === 'command' && greekLetters.has(token.value)) { text += token.value; this.index += 1; continue; }
                if (token.type === 'command' && unsupportedCommands.has(token.value)) fail('unsupported', t('formula.notRun', { command: `\\${token.value}` }));
                if (token.type === 'placeholder') fail('placeholder');
                fail('syntax', t('formula.holdsName', { code: `\\${command}{…}` }));
            }
            if (!text.length) fail('syntax', t('formula.emptyName', { code: `\\${command}{}` }));
            if (/^[0-9]+$/.test(text)) return { digitsText: text };
            if (!/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9_]+)?$/.test(text) || text.endsWith('_')) fail('syntax', t('formula.notAName', { code: `\\${command}{${text}}` }));
            return { nameText: text };
        }
        const single = this.next();
        if (single?.type === 'char' && /[A-Za-z]/.test(single.value)) return { nameText: single.value };
        if (single?.type === 'char' && /[0-9]/.test(single.value)) return { digitsText: single.value };
        if (single?.type === 'command' && greekLetters.has(single.value)) return { nameText: single.value };
        fail('syntax', t('formula.needsNameInBraces', { command: `\\${command}` }));
    }

    commandAtom(token, atClose, script) {
        const value = token.value;
        if (greekLetters.has(value)) { this.next(); return { greek: value }; }
        if (nameStyles.has(value)) {
            const name = this.styledName(value);
            if (name.digitsText !== undefined) return number(Number(name.digitsText), { literal: true, digits: name.digitsText });
            // \mathrm{flow}\mathrm{rate} shows as the one word flowrate (and the editor writes it back so).
            if (name.nameText !== undefined && /^[A-Za-z][A-Za-z0-9]*$/.test(name.nameText)) {
                const pieces = [name.nameText];
                while (this.isCommand(this.rawPeek(), value) && this.isChar(this.tokens[this.index + 1], '{')) {
                    const saved = this.index;
                    const next = this.styledName(value);
                    if (next.nameText === undefined || !/^[A-Za-z0-9]+$/.test(next.nameText)) { this.index = saved; break; }
                    pieces.push(next.nameText);
                }
                if (pieces.length > 1) {
                    const word = functionWords[pieces.join('')];
                    if (!(word && !this.bound.has(pieces.join('')) && this.opensArgument(this.peek()))) return { nameText: pieces.join(''), pieces };
                    name.nameText = pieces.join('');
                }
            }
            // \operatorname{…} names an operator whatever its case (\operatorname{Max}, as AI-written equations have it); \mathrm{Max} is a name.
            const word = functionWords[name.nameText] ?? (value === 'operatorname' ? functionWords[name.nameText?.toLowerCase()] : undefined);
            // \operatorname{…} names an operator: \operatorname{erf} is the function even beside a state named erf (written \mathrm{erf}).
            if (word && (value === 'operatorname' || !this.bound.has(name.nameText)) && (this.opensArgument(this.peek()) || (value === 'operatorname' && this.startsFactor(this.peek())))) {
                return this.application(word, name.nameText, { needsBrackets: value !== 'operatorname' });
            }
            if ((value === 'operatorname' || value === 'mathrm') && !this.bound.has(name.nameText) && !word
                && (unsupportedFunctions.has(name.nameText) || (value === 'operatorname' && unsupportedFunctions.has(name.nameText?.toLowerCase())))
                && (value === 'operatorname' || this.opensArgument(this.peek()))) {
                fail('unsupported', t('formula.notFunction', { name: name.nameText }));
            }
            if (value === 'operatorname' && name.nameText === 'mean' && !this.objective) fail('unsupported', t('formula.meanObjective'));
            return name;
        }
        if (unsupportedStyles.has(value)) fail('unsupported', t('formula.styleLetters', { command: `\\${value}`, code: '\\mathrm{…}' }));
        if (value === 'frac' || value === 'dfrac' || value === 'tfrac' || value === 'cfrac') return this.fraction(value);
        if (value === 'sqrt' || value === 'surd') return this.root(value);
        if (functionCommands[value]) {
            this.next();
            return this.application(functionCommands[value], value, { command: true });
        }
        if (value === 'pi') { this.next(); return { greek: 'pi' }; }
        if (value === 'exponentialE') { this.next(); return number(Math.E, { constant: 'exponentialE' }); }
        if (value === 'infty' || value === 'infin') fail('notFinite', t('formula.infinity'));
        if (value === 'left') return this.leftGroup();
        if (sizeCommands.has(value)) {
            this.next();
            return this.atom(atClose, { script });
        }
        if (value === '{' || value === 'lbrace' || value === 'lbrack' || value === 'lparen' || value === 'lgroup') return this.bracketGroup();
        if (value === 'lvert' || value === 'vert') return value === 'vert' ? this.barGroup() : this.explicitBars('lvert', 'rvert', 'Abs');
        if (value === 'lfloor') return this.explicitBars('lfloor', 'rfloor', 'Floor');
        if (value === 'lceil') return this.explicitBars('lceil', 'rceil', 'Ceil');
        if (value === 'boxed') {
            this.next();
            return this.bracedArgument('\\boxed');
        }
        if (value === 'color') {
            this.next();
            return this.atom(atClose);
        }
        if (value === 'rm' || value === 'it' || value === 'bf' || value === 'sf' || value === 'tt') {
            this.next();
            const run = this.runAtom();
            if (run.run === undefined) fail('syntax', t('formula.needsNameAfter', { command: `\\${value}` }));
            return { nameText: run.run };
        }
        if (bigOperators.has(value)) {
            if (this.objective && value === 'int') return this.integral();
            if (this.objective && value === 'lim') return this.limit();
            fail('unsupported', t('formula.notInEquation', { command: `\\${value}` }));
        }
        if (unsupportedFunctions.has(value)) fail('unsupported', t('formula.notFunction', { name: `\\${value}` }));
        if (value === 'sgn') { this.next(); return this.application('Sign', value, { command: true }); }
        if (constantNames.has(value)) { this.next(); return { nameText: value }; }
        if (value === 'over') fail('syntax', t('formula.overNeedsBefore'));
        if (value === '%' || value === 'degree') fail('syntax', t(value === '%' ? 'formula.percentNeedsNumber' : 'formula.degreeNeedsNumber'));
        if (value === '\\') fail('syntax', t('formula.newRow'));
        if (relations[value] || unsupportedRelations.has(value) || unsupportedOperators.has(value)) this.unexpected();
        if (explicitProducts.has(value) || value === 'div') fail('syntax', t('formula.missingBeforeOperator'));
        if (unsupportedCommands.has(value)) fail('unsupported', t('formula.notRun', { command: `\\${value}` }));
        if (value === 'right') fail('syntax', t('formula.rightWithoutLeft'));
        if (value === '}' || value === 'rbrace' || value === 'rbrack' || value === 'rparen' || value === 'rvert' || value === 'rfloor' || value === 'rceil') fail('syntax', t('formula.closingNoOpening'));
        if (value === 'land' || value === 'lor' || value === 'wedge' || value === 'vee' || value === 'lnot' || value === 'neg') fail('syntax', t('formula.logic'));
        fail('unsupported', t('formula.notCommand', { command: `\\${value}` }));
    }

    bracedArgument(what) {
        if (!this.isChar(this.peek(), '{')) {
            if (this.peek() === undefined) fail('syntax', t('formula.needsArgument', { what }));
            return this.atom(() => false, { script: true });
        }
        this.next();
        if (this.isChar(this.peek(), '}')) fail('syntax', t('formula.emptyArgument', { what }));
        const inside = this.overOrLogic(() => this.isChar(this.peek(), '}'));
        this.expectChar('}', 'formula.braceNotClosed');
        return { ...inside, grouped: true };
    }

    // One argument of \frac or \sqrt: braces, or one character (\frac12), or one command with its arguments.
    singleArgument(what) {
        const token = this.peek();
        if (token === undefined) fail('syntax', t('formula.needsArguments', { what }));
        if (this.isChar(token, '{')) return this.bracedArgument(what);
        if (token.type === 'char' && /[0-9]/.test(token.value)) { this.next(); return number(Number(token.value), { literal: true, single: true }); }
        if (token.type === 'char' && /[A-Za-z]/.test(token.value)) { this.next(); return { ...this.resolveRun(token.value, null, { from: this.index - 1, to: this.index }), single: true }; }
        if (token.type === 'command' || token.type === 'text') return this.postfixFree(token);
        fail('syntax', t('formula.needsArgumentsInBraces', { what }));
    }

    postfixFree(token) {
        this.skipSpaces();
        const from = this.index;
        const base = this.atom(() => false, { script: true });
        const at = base.pieces && base.pieces.length > 1 ? null : { from, to: this.index };
        if (base.greek !== undefined) return { ...(base.greek === 'pi' && !this.bound.has('pi') ? number(Math.PI, { constant: 'pi' }) : number(this.name(base.greek, at))), single: true };
        if (base.nameText !== undefined) return { ...number(this.name(base.nameText, at)), single: true };
        return base;
    }

    // Single-character arguments followed by a character of the same kind are ambiguous: \frac123 shows ½3.
    checkSingleFollowed(argument, what) {
        if (!argument.single) return;
        const following = this.rawPeek();
        if (following?.type !== 'char') return;
        const digit = /[0-9]/.test(following.value);
        const letter = /[A-Za-z]/.test(following.value);
        if ((argument.literal && digit) || (!argument.literal && letter)) fail('ambiguous', t('formula.oneCharacter', { what, after: following.value }));
    }

    fraction(command) {
        this.next();
        const derivativeMark = (at, numerator) => {
            let token = this.tokens[at];
            let after = at + 1;
            if (token?.type === 'command' && (token.value === 'partial' || token.value === 'differentialD')) return true;
            if (token?.type === 'command' && token.value === 'mathrm' && this.isChar(this.tokens[at + 1], '{') && this.isChar(this.tokens[at + 2], 'd') && this.isChar(this.tokens[at + 3], '}')) {
                token = this.tokens[at + 2];
                after = at + 4;
            }
            if (!(token?.type === 'char' && token.value === 'd')) return false;
            // What follows the d: a name (dx, d\theta, d^2x), or nothing for the numerator of d/dt.
            const next = this.tokens[after];
            if (next?.type === 'char' && /[A-Za-z]/.test(next.value)) return true;
            if (next?.type === 'char' && next.value === '^') return true;
            if (next?.type === 'command' && (greekLetters.has(next.value) || nameStyles.has(next.value))) return true;
            if (numerator && this.isChar(next, '}')) return true;
            return false;
        };
        if (this.isChar(this.rawPeek(), '{') && derivativeMark(this.index + 1, true)) {
            const numeratorEnd = readBraced(this.tokens.map((token) => (token.type === 'char' && (token.value === '{' || token.value === '}') ? token.value : 'x')).join(''), this.index);
            if (numeratorEnd && this.isChar(this.tokens[numeratorEnd.next], '{') && derivativeMark(numeratorEnd.next + 1, false)) {
                fail('unsupported', t('formula.derivative'));
            }
        }
        const numerator = this.singleArgument(`\\${command}`);
        const denominator = this.singleArgument(`\\${command}`);
        this.checkSingleFollowed(denominator, `\\${command}`);
        return number(['Divide', this.asNumber(numerator), this.asNumber(denominator)]);
    }

    root(command) {
        this.next();
        let index = null;
        if (command === 'sqrt' && this.isChar(this.peek(), '[')) {
            this.next();
            if (this.isChar(this.peek(), ']')) fail('syntax', t('formula.emptyRootIndex'));
            index = this.overOrLogic(() => this.isChar(this.peek(), ']'));
            this.expectChar(']', 'formula.rootIndexNotClosed');
        }
        let radicand;
        if (command === 'surd') radicand = this.product(() => false, true);
        else {
            if (this.isChar(this.peek(), '{') && this.isChar(this.peek(1), '}')) fail('syntax', t('formula.emptyRoot'));
            if (this.peek() === undefined) fail('syntax', t('formula.rootNeedsSomething'));
            radicand = this.isChar(this.peek(), '(') ? this.bracketGroup() : this.singleArgument('\\sqrt');
            this.checkSingleFollowed(radicand, '\\sqrt');
        }
        if (index === null) return number(['Sqrt', this.asNumber(radicand)]);
        return number(['Power', this.asNumber(radicand), ['Divide', 1, this.asNumber(index)]]);
    }

    // A function: its power (\sin^2), inverse (\sin^{-1}) or base (\log_2) after its name, then its argument: brackets, or the factors
    // written after it.
    application(name, written, { needsBrackets = false } = {}) {
        let power = null;
        let base = null;
        for (;;) {
            const token = this.rawPeek()?.type === 'space' ? null : this.rawPeek();
            if (this.isChar(token, '^') && power === null) {
                this.next();
                power = this.asNumber(this.scriptPower());
            } else if (this.isChar(token, '_') && base === null) {
                this.next();
                if (name !== 'Log' && !(this.objective && (name === 'Max' || name === 'Min'))) fail('unsupported', t('formula.subscriptOn', { what: written }));
                if (this.peek() === undefined) fail('syntax', t('formula.subscriptNeedsAfter'));
                base = this.asNumber(this.scriptValue({ ofFunction: true }));
            } else break;
        }
        let args;
        const following = this.peek();
        if (this.opensArgument(following)) {
            args = this.argumentList();
        } else {
            if (needsBrackets) fail('syntax', t('formula.argumentInBrackets', { what: written }));
            if (following === undefined || !this.startsFactor(following)) fail('syntax', t('formula.needsArgument', { what: written }));
            args = [this.product(() => false, true)];
            if (this.isDivision(this.peek())) fail('ambiguous', t('formula.divisionAmbiguous', { what: written }));
        }
        let operation = name;
        if (name === 'Arctan' && args.length === 2) operation = 'Arctan2';
        const arity = { Arctan2: [2, 2], Max: [this.objective ? 1 : 2, Infinity], Min: [this.objective ? 1 : 2, Infinity], Mean: [1, 1] }[operation] ?? [1, 1];
        if (args.length < arity[0] || args.length > arity[1]) {
            if (operation === 'Max' || operation === 'Min') fail('syntax', t('formula.twoOrMore', { what: written }));
            fail('syntax', arity[0] === arity[1] ? t('formula.takesArguments', { what: written, count: arity[0] }) : t('formula.takesArgumentsRange', { what: written, low: arity[0], high: arity[1] }));
        }
        if (operation === 'Mean' && !this.objective) fail('unsupported', t('formula.meanObjective'));
        const values = args.map((argument) => this.asNumber(argument));
        let json;
        if (operation === 'Log') json = base === null ? ['Ln', ...values] : ['Log', values[0], base];
        else if (operation === 'Lg') json = ['Log', values[0], 10];
        else if (operation === 'Lb') json = ['Log', values[0], 2];
        else if (operation === 'Log10') json = ['Log', values[0], 10];
        else if (operation === 'Ln' && base !== null) fail('unsupported', t('formula.subscriptOn', { what: '\\ln' }));
        else json = [operation, ...values];
        if (power !== null) {
            if (power === -1 || (Array.isArray(power) && power[0] === 'Negate' && power[1] === 1)) {
                if (!inverses[operation]) fail('unsupported', t('formula.inverse', { code: `${written}^{-1}` }));
                json = [inverses[operation], ...values];
            } else json = ['Power', json, power];
        }
        return number(json, { applied: true });
    }

    scriptPower() {
        const argument = this.scriptArgument('^', { ofFunction: true });
        if (argument.letter) return this.resolveRun(argument.letter, null, argument.at);
        return argument;
    }

    // The arguments in brackets after a function: one, or several separated by commas.
    argumentList() {
        let open = this.next();
        let close;
        let leftRight = false;
        if (this.isCommand(open) && sizeCommands.has(open.value)) open = this.next();
        if (this.isCommand(open, 'left')) {
            leftRight = true;
            open = this.next();
        }
        const kind = open.type === 'char' ? open.value : open.value === '{' || open.value === 'lbrace' ? '{' : open.value === 'lbrack' ? '[' : open.value === 'lparen' ? '(' : null;
        if (kind === null) fail('syntax', t('formula.functionBrackets'));
        close = { '(': ')', '[': ']', '{': '}' }[kind];
        const atClose = () => this.closes(close, leftRight);
        if (atClose()) fail('syntax', t('formula.functionEmpty'));
        const args = [this.overOrLogic(() => atClose() || this.isChar(this.peek(), ','))];
        while (this.isChar(this.peek(), ',')) {
            this.next();
            if (atClose()) fail('syntax', t('formula.argumentAfterComma'));
            args.push(this.overOrLogic(() => atClose() || this.isChar(this.peek(), ',')));
        }
        this.close(close, leftRight);
        return args;
    }

    closes(close, leftRight) {
        let token = this.peek();
        let offset = 0;
        if (leftRight) return this.isCommand(token, 'right');
        if (this.isCommand(token) && sizeCommands.has(token.value)) { offset = 1; token = this.peek(1); }
        if (close === '}') return this.isCommand(token, '}') || this.isCommand(token, 'rbrace');
        if (close === ']') return this.isChar(token, ']') || this.isCommand(token, 'rbrack');
        if (close === ')') return this.isChar(token, ')') || this.isCommand(token, 'rparen');
        return offset === 99;
    }

    close(close, leftRight) {
        let token = this.next();
        if (leftRight) {
            if (!this.isCommand(token, 'right')) fail('syntax', t('formula.leftNoRight'));
            token = this.next();
            const name = this.delimiterName(token);
            if (name !== close && !(close === '}' && name === '{')) fail('syntax', t('formula.leftRightMismatch'));
            if (close === '}' && name !== '}') fail('syntax', t('formula.leftRightMismatch'));
            return;
        }
        if (this.isCommand(token) && sizeCommands.has(token.value)) token = this.next();
        const name = this.delimiterName(token);
        if (name !== close) fail('syntax', t(token === undefined ? 'formula.bracketNotClosed' : 'formula.bracketsMismatch'));
    }

    delimiterName(token) {
        if (token === undefined) return null;
        if (token.type === 'char') return delimiterNames[token.value] ?? null;
        if (token.type === 'command') return delimiterNames[`\\${token.value}`] ?? null;
        return null;
    }

    bracketGroup() {
        let open = this.next();
        if (this.isCommand(open) && sizeCommands.has(open.value)) open = this.next();
        const kind = this.delimiterName(open);
        const close = { '(': ')', '[': ']', '{': '}' }[kind];
        if (!close) fail('syntax', t('formula.openingExpected'));
        const atClose = () => this.closes(close, false);
        if (atClose()) fail('syntax', t('formula.emptyBrackets'));
        const inside = this.overOrLogic(atClose);
        if (this.peek() === undefined) fail('syntax', t('formula.bracketNotClosed'));
        this.close(close, false);
        return { ...inside, grouped: true, literal: false, flat: false, sum: false, split: false, named: false, tenPower: undefined };
    }

    // Braces show nothing: one thing inside is that thing; a sum inside, next to anything, shows as something else (2{x+y} shows 2x+y).
    braceGroup() {
        const before = this.tokens[this.index - 1];
        this.next();
        const token = this.peek();
        if (this.isChar(token, '}')) fail('syntax', t('formula.emptyBraces'));
        if (this.isCommand(token) && fontSwitches.has(token.value)) {
            this.next();
            const run = this.runAtom();
            if (run.run === undefined) fail('syntax', t('formula.needsNameAfter', { command: `\\${token.value}` }));
            this.expectChar('}', 'formula.braceNotClosed');
            return { nameText: run.run };
        }
        if (this.isCommand(token) && unsupportedStyles.has(token.value)) fail('unsupported', t('formula.styleLettersShort', { command: `\\${token.value}` }));
        const named = this.bracedName();
        if (named !== null) return named;
        const inside = this.overOrLogic(() => this.isChar(this.peek(), '}'));
        if (this.peek() === undefined) fail('syntax', t('formula.braceNotClosed'));
        this.expectChar('}', 'formula.braceNotClosed');
        if (inside.sum || inside.type === 'condition') {
            const after = this.rawPeek()?.type === 'space' ? this.peek() : this.rawPeek();
            // Next to a + (or a - after it), a bracket or \over, a sum reads the same with or without the braces; anywhere else it does not.
            const startsContext = before === undefined || this.isChar(before, '(') || this.isChar(before, '{') || this.isChar(before, '[') || this.isChar(before, '+')
                || this.isChar(before, ',') || this.isCommand(before, 'left') || this.isCommand(before, 'over') || before.type === 'space' && this.tokens[this.tokens.indexOf(before) - 1] === undefined;
            const endsContext = after === undefined || this.isChar(after, ')') || this.isChar(after, '}') || this.isChar(after, ']') || this.isChar(after, '+') || this.isChar(after, '-')
                || this.isChar(after, ',') || this.isCommand(after, 'right') || this.isCommand(after, 'over');
            if (!(startsContext && endsContext)) fail('ambiguous', t('formula.bracesHidden'));
        }
        return { ...inside, grouped: true, literal: inside.literal, flat: false, named: false, tenPower: undefined };
    }

    // A name alone in braces, perhaps with a subscript, as the base of a subscript or superscript: {L_z}_i, {\lambda}_{L}, {{h}_{conv}}.
    bracedName() {
        const saved = this.index;
        const restore = () => { this.index = saved; return null; };
        this.skipSpaces();
        const token = this.rawPeek();
        let text;
        if (this.isChar(token, '{')) {
            this.index += 1;
            const inner = this.bracedName();
            if (inner === null) return restore();
            text = inner.nameText;
        } else if (token?.type === 'char' && /[A-Za-z]/.test(token.value)) {
            text = '';
            while (this.rawPeek()?.type === 'char' && /[A-Za-z0-9]/.test(this.rawPeek().value)) text += this.next().value;
        } else if (token?.type === 'command' && greekLetters.has(token.value) && token.value !== 'pi') {
            this.index += 1;
            text = token.value;
        } else if (token?.type === 'command' && nameStyles.has(token.value)) {
            const name = this.styledName(token.value);
            if (name.nameText === undefined) return restore();
            text = name.nameText;
        } else return restore();
        if (this.isChar(this.rawPeek(), '_')) {
            this.index += 1;
            text = `${text}_${this.subscriptName()}`;
        }
        this.skipSpaces();
        if (!this.isChar(this.rawPeek(), '}')) return restore();
        this.index += 1;
        // Only worth it when a subscript follows, or the name was styled: {x} on its own reads as x either way.
        const following = this.rawPeek();
        if (!this.isChar(following, '_') && !this.isChar(following, '^')) return restore();
        return { nameText: text };
    }

    barGroup() {
        const open = this.next();
        if (open.bar !== 'open') fail('syntax', t('formula.barsUnpaired'));
        const atClose = () => { const token = this.peek(); return (this.isChar(token, '|') || this.isCommand(token, 'vert')) && token.bar === 'close'; };
        if (atClose()) fail('syntax', t('formula.emptyBars'));
        const inside = this.overOrLogic(atClose);
        const close = this.next();
        if (!close || close.bar !== 'close') fail('syntax', t('formula.barsUnpaired'));
        return number(['Abs', this.asNumber(inside)], { grouped: true });
    }

    explicitBars(open, close, operation) {
        this.next();
        const atClose = () => this.isCommand(this.peek(), close);
        if (atClose()) fail('syntax', t('formula.nothingBetweenBars'));
        const inside = this.overOrLogic(atClose);
        if (!atClose()) fail('syntax', t('formula.openNoClose', { open: `\\${open}`, close: `\\${close}` }));
        this.next();
        return number([operation, this.asNumber(inside)], { grouped: true });
    }

    leftGroup() {
        this.next();
        const open = this.next();
        const kind = this.delimiterName(open);
        if (kind === null) fail('syntax', t('formula.leftNeedsBracket'));
        if (kind === '{' && this.is(this.peek(), 'begin', 'array')) return this.arrayCases();
        if (kind === '.' ) fail('syntax', t('formula.leftDot'));
        if (kind === 'langle') fail('unsupported', t('formula.angleBrackets'));
        if (kind === '||') fail('unsupported', t('formula.norm'));
        const closeKind = { '(': ')', '[': ']', '{': '}', '|': '|', lfloor: 'rfloor', lceil: 'rceil' }[kind];
        if (!closeKind) fail('syntax', t('formula.leftCannotOpen', { code: `\\left${open.value ?? ''}` }));
        const atClose = () => this.isCommand(this.peek(), 'right');
        if (atClose()) fail('syntax', t('formula.emptyBrackets'));
        const inside = this.overOrLogic(atClose);
        if (!atClose()) fail('syntax', t('formula.leftNoRight'));
        this.next();
        const closing = this.delimiterName(this.next());
        if (closing !== closeKind) fail('syntax', t('formula.leftRightMismatch'));
        if (kind === '|') return number(['Abs', this.asNumber(inside)], { grouped: true });
        if (kind === 'lfloor') return number(['Floor', this.asNumber(inside)], { grouped: true });
        if (kind === 'lceil') return number(['Ceil', this.asNumber(inside)], { grouped: true });
        return { ...inside, grouped: true, literal: false, flat: false, sum: false, split: false, named: false, tenPower: undefined };
    }

    // ---- environments
    environment(token) {
        const name = token.value;
        if (name === 'cases' || name === 'dcases' || name === 'cases*') {
            this.next();
            return this.casesRows((t) => this.is(t, 'end', name), `\\end{${name}}`, () => this.next());
        }
        if (name === 'array') fail('unsupported', t('formula.array'));
        if (/matrix$/.test(name)) fail('unsupported', t('formula.matrix'));
        if (name === 'equation' || name === 'equation*') {
            this.next();
            const inside = this.overOrLogic(() => this.is(this.peek(), 'end', name));
            if (!this.is(this.next(), 'end', name)) fail('syntax', t('formula.beginNoEnd', { code: `\\begin{${name}}` }));
            return inside;
        }
        fail('unsupported', t('formula.beginNotRun', { code: `\\begin{${name}}` }));
    }

    arrayCases() {
        this.next();
        return this.casesRows((t) => this.is(t, 'end', 'array'), '\\end{array}', () => {
            this.next();
            if (!this.isCommand(this.next(), 'right') || this.delimiterName(this.next()) !== '.') fail('syntax', t('formula.casesArrayEnd', { code: '\\left\\{', end: '\\right.' }));
        });
    }

    casesRows(isEnd, endName, finish) {
        const rows = [];
        const atCell = () => { const t = this.peek(); return t === undefined || this.isChar(t, '&') || this.isCommand(t, '\\') || isEnd(t); };
        const otherwiseWord = (token) => this.is(token, 'text') && /^(otherwise|else)[.,]?$/.test(token.value.trim());
        for (;;) {
            if (this.peek() === undefined) fail('syntax', t('formula.casesNoEnd', { end: endName }));
            if (isEnd(this.peek())) break;
            if (atCell()) fail('syntax', t('formula.casesRowEmpty'));
            if (otherwiseWord(this.peek())) fail('syntax', t('formula.casesRowNeeds'));
            const value = this.overOrLogic(() => atCell() || (this.isChar(this.peek(), ',') && (this.isChar(this.peek(1), '&'))));
            if (this.isChar(this.peek(), ',')) this.next();
            if (!this.isChar(this.peek(), '&')) fail('syntax', t('formula.casesRowNeeds'));
            this.next();
            let condition;
            if (atCell() && !this.isChar(this.peek(), '&')) condition = 'True';
            else if (otherwiseWord(this.peek())) { this.next(); condition = 'True'; }
            else {
                if (this.is(this.peek(), 'text') && /^(if|when|for)$/.test(this.peek().value.trim())) this.next();
                const parsed = this.overOrLogic(() => atCell() || ((this.isChar(this.peek(), ',') || this.isChar(this.peek(), '.')) && (this.isCommand(this.peek(1), '\\') || isEnd(this.peek(1)) || this.peek(1) === undefined)));
                if (this.isChar(this.peek(), ',') || this.isChar(this.peek(), '.')) this.next();
                condition = parsed;
            }
            if (this.isChar(this.peek(), '&')) fail('syntax', t('formula.casesTwoColumns'));
            rows.push([value, condition]);
            if (this.isCommand(this.peek(), '\\')) { this.next(); continue; }
            if (isEnd(this.peek())) break;
            fail('syntax', t('formula.casesNoEnd', { end: endName }));
        }
        if (!rows.length) fail('syntax', t('formula.casesNeedsRows'));
        finish();
        const json = ['Which'];
        rows.forEach(([value, condition], index) => {
            if (condition === 'True') {
                if (index !== rows.length - 1) fail('otherwise');
                json.push('True');
            } else json.push(this.asCondition(condition));
            json.push(this.asNumber(value));
        });
        if (json.at(-2) !== 'True') fail('otherwise');
        return number(json, { grouped: true });
    }

    // ---- a tuning objective's summaries
    integralEnds() { return this.integralEndsAt(this.index); }

    // How many tokens from `index` the dt ending an integral's body takes, spaces before it included (dt, \,dt, \mathrm{d}t,
    // \differentialD t), or 0 where there is none.
    integralEndsAt(index) {
        if (!this.inIntegral) return 0;
        let at = index;
        while (this.tokens[at]?.type === 'space') at += 1;
        const token = (offset) => this.tokens[at + offset];
        let width = 0;
        if (this.isChar(token(0), 'd')) width = 1;
        else if (this.isCommand(token(0), 'differentialD')) width = 1;
        else if ((this.isCommand(token(0), 'mathrm') || this.isCommand(token(0), 'operatorname')) && this.isChar(token(1), '{') && this.isChar(token(2), 'd')
            && this.isChar(token(3), '}')) width = 4;
        if (!width) return 0;
        // A space may stand between \differentialD or \mathrm{d} and the t, not between d and t.
        let after = at + width;
        if (width > 1 || !this.isChar(token(0), 'd')) while (this.tokens[after]?.type === 'space') after += 1;
        if (!this.isChar(this.tokens[after], 't')) return 0;
        const following = this.tokens[after + 1];
        if (following?.type === 'char' && /[A-Za-z0-9]/.test(following.value)) return 0;
        return after + 1 - index;
    }

    integral() {
        this.next();
        let lower = null;
        let upper = null;
        for (let count = 0; count < 2; count += 1) {
            if (this.isChar(this.rawPeek(), '_')) { this.next(); lower = this.asNumber(this.scriptValue()); }
            else if (this.isChar(this.rawPeek(), '^')) { this.next(); upper = this.asNumber(this.scriptValue()); }
        }
        if (lower !== 0 || upper !== 'T') fail('unsupported', t('formula.integralObjective', { button: t('tuning.summaryLabel.integral') }));
        this.inIntegral = true;
        const body = this.sum(() => this.integralEnds() > 0);
        const end = this.integralEnds();
        if (!end) fail('syntax', t('formula.integralDt'));
        this.index += end;
        this.inIntegral = false;
        return number(['Integrate', this.asNumber(body)], { grouped: true });
    }

    scriptValue(options = {}) {
        const argument = this.scriptArgument('_', options);
        if (argument.letter) return this.resolveRun(argument.letter, null, argument.at);
        return argument;
    }

    limit() {
        this.next();
        if (!this.isChar(this.rawPeek(), '_')) fail('unsupported', t('formula.limitObjective'));
        this.next();
        this.expectChar('{');
        const variable = this.next();
        const arrow = this.next();
        const target = this.next();
        this.expectChar('}');
        if (!this.isChar(variable, 't') || !(this.isCommand(arrow, 'to') || this.isCommand(arrow, 'rightarrow')) || !this.isChar(target, 'T')) {
            fail('unsupported', t('formula.limitObjective'));
        }
        if (!this.opensArgument(this.peek())) fail('syntax', t('formula.finalBrackets'));
        const [body, ...rest] = this.argumentList();
        if (rest.length) fail('syntax', t('formula.finalOne'));
        return number(['Final', this.asNumber(body)], { grouped: true });
    }

    // ---- kinds
    asNumber(value) {
        if (value.type === 'condition') fail(value.relation === 'Equal' ? 'equation' : 'comparison');
        if (value.json === undefined) {
            // A name not yet looked up (a styled name used directly).
            if (value.nameText !== undefined) return this.name(value.nameText, value.at ?? null);
            if (value.run !== undefined) return this.resolveRun(value.run, null, value.at ?? null).json;
            if (value.greek !== undefined) return value.greek === 'pi' && !this.bound.has('pi') ? Math.PI : this.name(value.greek, value.at ?? null);
            if (value.letter !== undefined) return this.resolveRun(value.letter, null, value.at ?? null).json;
            fail('syntax');
        }
        return value.json;
    }

    asCondition(value) {
        if (value.type !== 'condition') fail('condition');
        return value.json;
    }
}

// Punctuation ending a sentence, which equations copied from a text carry: x. or x, at the very end.
function dropFinalPunctuation(tokens) {
    let end = tokens.length;
    while (end > 0 && tokens[end - 1].type === 'space') end -= 1;
    if (end > 0 && tokens[end - 1].type === 'char' && (tokens[end - 1].value === '.' || tokens[end - 1].value === ',' || tokens[end - 1].value === ';')) {
        const previous = tokens[end - 2];
        if (previous?.type === 'command' && (previous.value === 'right' || previous.value === 'left' || sizeCommands.has(previous.value))) return;
        // 5. stays a number (it reads the same either way); x. and x\,. lose the stop.
        tokens.splice(end - 1, 1);
        if (previous === undefined) return;
    }
}

function topLevelEquals(tokens) {
    let depth = 0;
    let environments = 0;
    for (const token of tokens) {
        if (token.type === 'begin') environments += 1;
        else if (token.type === 'end') environments -= 1;
        else if (token.type === 'char' && '([{'.includes(token.value)) depth += 1;
        else if (token.type === 'char' && ')]}'.includes(token.value)) depth -= 1;
        else if (token.type === 'command' && token.value === 'left') depth += 1;
        else if (token.type === 'command' && token.value === 'right') depth -= 1;
        else if (depth === 0 && environments === 0 && token.type === 'char' && token.value === '=') return tokens[tokens.indexOf(token) - 1]?.value === ':' ? 'assign' : true;
    }
    return false;
}

// LaTeX as MathJSON, reading names against `bindings` (each { symbol }). `extraSymbols` are further names in scope; `objective` reads a
// tuning objective's summaries (\int_{0}^{T} … dt, \lim_{t\to T}, \max and \min of one expression, \operatorname{mean}). `locate` adds
// `names`: each name read, once for each place it stands, as { name, start, end } (offsets into `latex`; null where not known).
export function readLatex(latex, bindings = [], { extraSymbols = [], objective = false, locate = false, crossings = false } = {}) {
    const bound = new Set([...bindings.map((binding) => binding.symbol), ...extraSymbols]);
    let tokens = [];
    let offset = 0;
    const located = (reader) => {
        const seen = new Set();
        const names = [];
        for (const { name, at } of reader?.occurrences ?? []) {
            const known = at && at.to > at.from && tokens[at.from] && tokens[at.to - 1] && (!at.cut || (tokens[at.cut.from] && tokens[at.cut.to - 1]));
            const item = known ? { name, start: offset + tokens[at.from].start, end: offset + tokens[at.to - 1].end } : { name, start: null, end: null };
            // A subscript apart from its name (x^2_1): where it stands, to be taken out when the name is rewritten.
            if (known && at.cut) item.cut = { start: offset + tokens[at.cut.from].start, end: offset + tokens[at.cut.to - 1].end };
            const key = `${item.name}|${item.start}|${item.end}`;
            if (known && seen.has(key)) continue;
            seen.add(key);
            names.push(item);
        }
        return names;
    };
    // Each = and ≠ in the order written, where its operator and its comparison stand in `latex`.
    const span = ({ from, to }) => ({ start: offset + tokens[from].start, end: offset + tokens[to - 1].end });
    const locatedComparisons = (reader) => (reader?.comparisons ?? [])
        .filter((item) => tokens[item.operator.from] && tokens[item.operator.to - 1] && tokens[item.comparison.from] && tokens[item.comparison.to - 1])
        .sort((a, b) => a.operator.from - b.operator.from)
        .map((item) => ({ ...span(item.operator), comparison: span(item.comparison), relation: item.relation, tolerance: item.tolerance, offered: item.offered, sides: item.sides }));
    const result = (problems, mathJson = null, reader = null) => ({
        valid: problems.length === 0,
        mathJson,
        symbols: reader ? [...reader.used] : [],
        unknownSymbols: reader ? [...reader.unknown] : [],
        problems,
        errors: problems.map((item) => item.message),
        ...(locate ? { names: located(reader), comparisons: locatedComparisons(reader) } : {})
    });
    const problemOf = (error) => {
        if (!(error instanceof Problem)) {
            // A formula so deep it exhausts the stack, or a fault of the reader's own: never thrown to the caller.
            if (typeof process !== 'undefined' && process.env?.LATEX_READER_DEBUG) console.error(error);
            return { kind: 'syntax', message: t(error instanceof RangeError ? 'formula.tooDeep' : 'formula.unreadable') };
        }
        return { kind: error.kind, message: messages[error.kind](error.detail) };
    };
    let reader = null;
    try {
        if (typeof latex !== 'string' || !latex.trim()) return result([{ kind: 'empty', message: messages.empty() }]);
        const inner = unwrap(latex);
        offset = inner.offset;
        tokens = tokenize(inner.text);
        dropFinalPunctuation(tokens);
        if (!tokens.some((token) => token.type !== 'space')) return result([{ kind: 'empty', message: messages.empty() }]);
        const equals = topLevelEquals(tokens);
        if (equals === 'assign') return result([{ kind: 'unsupported', message: t('formula.assign') }]);
        if (equals) return result([{ kind: 'equation', message: messages.equation() }]);
        markBars(tokens);
        reader = new Reader(tokens, bound, { objective, crossings });
        const value = reader.formula();
        const mathJson = reader.asNumber(value);
        const withE = reader.unknown.find((name) => /^[A-Za-z]+$/.test(name) && name.includes('e') && [...name].every((letter) => letter === 'e' || bound.has(letter)));
        const hint = withE ? ` ${t('formula.eulerHint', { product: [...withE].join(` ${t('formula.times')} `) })}` : '';
        const problems = reader.unknown.length ? [{ kind: 'unknown', message: messages.unknown(reader.unknown) + hint, names: [...reader.unknown] }] : [];
        return result(problems, mathJson, reader);
    } catch (error) {
        return result([problemOf(error)], null, reader);
    }
}

// ---- Writing ----------------------------------------------------------------------------------------------------------------------
// MathJSON as LaTeX that readLatex reads back as exactly the same MathJSON (with the same names in scope): every bracket that keeps a
// structure apart is written, every name is written so it cannot be read as anything else, and no two names stand side by side.

const writtenFunctions = { Sin: '\\sin', Cos: '\\cos', Tan: '\\tan', Arcsin: '\\arcsin', Arccos: '\\arccos', Arctan: '\\arctan', Tanh: '\\tanh', Sinh: '\\sinh',
    Cosh: '\\cosh', Sec: '\\sec', Csc: '\\csc', Cot: '\\cot', Exp: '\\exp', Ln: '\\ln', Sign: '\\operatorname{sgn}', Erf: '\\operatorname{erf}', Max: '\\max',
    Min: '\\min', Arctan2: '\\arctan',
    // LaTeX has no command for the inverse hyperbolic functions: written as MathLive writes them when typed.
    Arsinh: '\\operatorname{arsinh}', Arcosh: '\\operatorname{arcosh}', Artanh: '\\operatorname{artanh}' };
// A tolerance as an equality writes it: 10^{-9} for a power of ten, otherwise as a number is written.
export function toleranceText(value) {
    const [mantissa, exponent] = value.toExponential().split('e');
    return value !== 0 && mantissa === '1' && Math.abs(Number(exponent)) >= 3 ? `10^{${Number(exponent)}}` : numberText(value);
}
const writtenComparisons = { Less: '<', LessEqual: '\\le ', Greater: '>', GreaterEqual: '\\ge ', Equal: '=', NotEqual: '\\ne ',
    RisesThrough: '\\nearrow ', FallsThrough: '\\searrow ', Crosses: '\\updownarrow ' };
const left = (text) => `\\left(${text}\\right)`;

function numberText(value) {
    if (!Number.isFinite(value)) throw new Error(`${value} cannot be written as LaTeX.`); // i18n-ignore: an internal check: a bug if a person ever meets it
    if (Object.is(value, -0)) return '-0';
    const magnitude = Math.abs(value);
    let text = String(magnitude);
    if (/e/i.test(text)) {
        const [mantissa, exponent] = magnitude.toExponential().split('e');
        text = `${mantissa}\\times10^{${Number(exponent)}}`;
    }
    return value < 0 ? `-${text}` : text;
}

// How a name is written: one letter bare, anything longer as \mathrm{…}.
export function nameLatex(name) {
    if (!/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)*$/.test(name)) throw new Error(`${name} cannot be written as a name.`); // i18n-ignore: an internal check: a bug if a person ever meets it
    return name.length === 1 ? name : `\\mathrm{${name}}`;
}

const isOperation = (expression, ...names) => Array.isArray(expression) && names.includes(expression[0]);
const negativeNumber = (expression) => typeof expression === 'number' && (expression < 0 || Object.is(expression, -0));

// `spell` writes a name (nameLatex unless given): a reader's way of writing it (y_{\mathrm{A}}), which must read back as that name.
export function writeLatex(expression, spell = nameLatex) {
    if (typeof expression === 'number') return numberText(expression);
    if (typeof expression === 'string') return expression === 'True' ? '\\text{otherwise}' : spell(expression);
    if (!Array.isArray(expression) || typeof expression[0] !== 'string') throw new Error('An expression is a number, a name or an operation.'); // i18n-ignore: an internal check: a bug if a person ever meets it
    const [operator, ...operands] = expression;
    const write = (operand) => writeLatex(operand, spell);
    const subtrahend = (operand) => {
        const text = write(operand);
        return typeof operand === 'number' || isOperation(operand, 'Add', 'Negate') ? left(text) : text;
    };
    if (writtenFunctions[operator]) return `${writtenFunctions[operator]}${left(operands.map(write).join(','))}`;
    if (writtenComparisons[operator]) return operands.map(write).join(writtenComparisons[operator]);
    if (operator === 'EqualWithin' || operator === 'NotEqualWithin') {
        return `${write(operands[0])}\\overset{\\pm ${toleranceText(operands[2])}}{${operator === 'EqualWithin' ? '=' : '\\ne '}}${write(operands[1])}`;
    }
    switch (operator) {
    case 'Add': return operands.map((operand, index) => {
        if (isOperation(operand, 'Add')) return `${index ? '+' : ''}${left(write(operand))}`;
        if (index === 0) return write(operand);
        if (negativeNumber(operand)) return numberText(operand);
        if (isOperation(operand, 'Negate')) return `-${subtrahend(operand[1])}`;
        return `+${write(operand)}`;
    }).join('');
    case 'Negate': return `-${subtrahend(operands[0])}`;
    case 'Multiply': return operands.map((operand, index) => {
        const text = write(operand);
        const wrap = negativeNumber(operand) || isOperation(operand, 'Add', 'Negate', 'Multiply') || (typeof operand === 'number' && /e/i.test(String(operand)))
            // 2\cdot 10^{3} would read as the number 2000.
            || (index > 0 && typeof operands[index - 1] === 'number' && isOperation(operand, 'Power') && operand[1] === 10 && Number.isInteger(operand[2]));
        return wrap ? left(text) : text;
    }).join('\\cdot ');
    case 'Divide': return `\\frac{${write(operands[0])}}{${write(operands[1])}}`;
    case 'Power': {
        const [base, exponent] = operands;
        const plain = typeof base === 'string' || (typeof base === 'number' && !negativeNumber(base) && !/e/i.test(String(base)))
            || isOperation(base, 'Abs', 'Sqrt', 'Floor', 'Ceil', ...Object.keys(writtenFunctions));
        return `${plain ? write(base) : left(write(base))}^{${write(exponent)}}`;
    }
    case 'Log':
        if (operands.length === 1) return `\\ln${left(write(operands[0]))}`;
        return `\\log_{${write(operands[1])}}${left(write(operands[0]))}`;
    case 'Sqrt': return `\\sqrt{${write(operands[0])}}`;
    case 'Abs': return `\\left|${write(operands[0])}\\right|`;
    case 'Floor': return `\\left\\lfloor ${write(operands[0])}\\right\\rfloor `;
    case 'Ceil': return `\\left\\lceil ${write(operands[0])}\\right\\rceil `;
    case 'And': return operands.map((operand) => left(write(operand))).join('\\land ');
    case 'Or': return operands.map((operand) => left(write(operand))).join('\\lor ');
    case 'Not': return `\\lnot${left(write(operands[0]))}`;
    case 'Which': {
        const rows = [];
        for (let index = 0; index < operands.length; index += 2) rows.push(`${write(operands[index + 1])}&${write(operands[index])}`);
        return `\\begin{cases}${rows.join('\\\\')}\\end{cases}`;
    }
    default: throw new Error(`The operation ${operator} cannot be written as LaTeX.`); // i18n-ignore: an internal check: a bug if a person ever meets it
    }
}

// (subtrahend, above: what follows a minus is bracketed when it would otherwise read differently -- a number would become negative, a
// sum would lose its brackets, two minus signs would merge.)

// ---- Renaming -------------------------------------------------------------------------------------------------------------------------
// `latex` with names written another way: `renames` maps a name to { name, latex }, the name it becomes and how that is written. Each
// place the reader read the name is rewritten and everything else is left as it was typed; read again (with `bindings` and the new names
// in scope) it must be the same formula with the names changed, or it is written afresh from the formula instead, which reads right but
// loses how it was typed. Null when the LaTeX cannot be read, for the caller to deal with as text.
export function renameNames(latex, renames, bindings = [], options = {}) {
    if (!renames.size) return latex;
    const scope = [...bindings, ...[...renames.keys()].map((symbol) => ({ symbol }))];
    const read = readLatex(latex, scope, { ...options, locate: true });
    if (read.mathJson === null) return null;
    const renamed = (expression) => {
        if (typeof expression === 'string') return renames.get(expression)?.name ?? expression;
        if (!Array.isArray(expression)) return expression;
        return [expression[0], ...expression.slice(1).map(renamed)];
    };
    const expected = JSON.stringify(renamed(read.mathJson));
    const newScope = [...bindings.filter((binding) => !renames.has(binding.symbol)), ...[...renames.values()].map((item) => ({ symbol: item.name }))];
    const readsRight = (text) => {
        const again = readLatex(text, newScope, options);
        return again.mathJson !== null && JSON.stringify(again.mathJson) === expected;
    };
    const named = read.names.filter((item) => renames.has(item.name));
    const edits = named.flatMap((item) => [{ start: item.start, end: item.end, latex: renames.get(item.name).latex },
        ...(item.cut ? [{ start: item.cut.start, end: item.cut.end, latex: '' }] : [])]).sort((a, b) => (a.start ?? -1) - (b.start ?? -1));
    const locatable = edits.every((item, index) => item.start !== null && (index === 0 || item.start >= edits[index - 1].end));
    if (locatable) {
        for (const braced of [false, true]) {
            const text = spliceNames(latex, edits, braced);
            if (readsRight(text)) return text;
        }
    }
    const spellings = new Map([...renames.values()].map((item) => [item.name, item.latex]));
    try {
        const written = writeLatex(renamed(read.mathJson), (name) => spellings.get(name) ?? nameLatex(name));
        return readsRight(written) ? written : null;
    } catch {
        return null;
    }
}

// The edits made: each { start, end, latex } put in place, kept apart from what it now stands beside (a single letter beside another
// letter would make one run of them; a command beside a letter would take it into its name). A replacement of one character that was
// a script or an argument without braces (x^k, x^\omega, \frac1k) is braced, as TeX takes one token there; `braced` braces every
// replacement of one character, for what that misses.
const takesOneToken = /(?:[\^_]|\\(?:[dt]?frac|sqrt|surd)(?:\s*(?:[A-Za-z0-9]|\{[^{}]*\}|\[[^\]]*\]))?)\s*$/;
function spliceNames(latex, edits, braced) {
    let text = '';
    let at = 0;
    const join = (piece, edited) => {
        if (!piece) return;
        const previous = text.match(/(\\?)([A-Za-z0-9]+)$/);
        if (previous && /^[A-Za-z0-9]/.test(piece)) {
            if (previous[1]) text += ' ';
            else if (edited || /[A-Za-z]/.test(previous[2])) text += /^[0-9]/.test(piece) && /^[0-9]+$/.test(previous[2]) ? '' : '\\,';
        }
        text += piece;
    };
    for (const edit of edits) {
        join(latex.slice(at, edit.start), false);
        // Right after ^, _ or \frac the name was one token (braced, the brace would stand there instead).
        const long = edit.latex.length > 1;
        join(long && (takesOneToken.test(text) || (braced && edit.end - edit.start === 1)) ? `{${edit.latex}}` : edit.latex, true);
        at = edit.end;
    }
    join(latex.slice(at), false);
    return text;
}
