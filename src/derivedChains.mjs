/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The derived chains of a model (docs/proposals/algebraicConstraints.md, Higher index, stage 7: "nothing is solved that the person cannot
// read"). A condition reading only Rate states (a pendulum's rod, x² + y² = L²), or a balance of them, is kept by differentiating it in time;
// the engine returns, on its constraintIndexReduced finding, every level exactly as the run keeps it (engine/src/indexReduction.cpp's
// DerivedChain): the equation as written, each derived level, and the last, which finds a value at every instant. The card shows those
// levels, and only those: the engine is their single source. `shown` writes a Rate state's rate that is more than one value as its own
// symbol (r<state id>, typeset as a dot over the state); `rates` gives each, so `withRates(shown, rates, true)` is the level the run keeps.
// No DOM, so `npm test` runs it.

// A chain's key, for the person's choice of open or closed: a condition by its id (ids are unique in a model), a balance by its state.
export const derivedChainKey = (chain) => (chain.ownerKind === 'state' ? `balance:${chain.stateId}` : `condition:${chain.conditionId}`);

const parse = (text) => {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
};

// The chains a validation's findings carry (the decoded report's issues), by key. Each { key, label, ownerKind ('node' | 'edge' | 'state'),
// ownerId, conditionId (null for a balance), stateId (what it finds), levels: [{ mathJson, shown, moves: [stateId] }], rates: [{ stateId,
// mathJson }], startsNear: [stateId] }, every id a number.
export function derivedChainsOf(issues) {
    const chains = new Map();
    for (const issue of issues ?? []) {
        if (issue.code !== 'constraintIndexReduced') continue;
        for (const chain of issue.derivedChains ?? []) {
            const entry = {
                label: chain.label,
                ownerKind: chain.ownerKind,
                ownerId: Number(chain.ownerId),
                conditionId: chain.conditionId ? Number(chain.conditionId) : null,
                stateId: Number(chain.stateId),
                levels: (chain.levels ?? []).map((level) => ({ mathJson: parse(level.mathJson), shown: parse(level.shownMathJson), moves: (level.moves ?? []).map(Number) })),
                rates: (chain.rates ?? []).map((rate) => ({ stateId: Number(rate.stateId), mathJson: parse(rate.mathJson) })),
                startsNear: (chain.startsNear ?? []).map(Number)
            };
            entry.key = derivedChainKey(entry);
            chains.set(entry.key, entry);
        }
    }
    return chains;
}

// Every state a chain's correction moves, in the order its levels name them.
export const derivedChainMoves = (chain) => [...new Set(chain.levels.flatMap((level) => level.moves))];

// `shown` with each rate symbol replaced by its rate: the level the run keeps, operation for operation. A level whose first term was a rate
// itself took that rate's terms into its own sum as the engine composed it: put back the same way at the top (`top`), as the engine's
// withRates does.
export function withRates(expression, rates, top = false) {
    const rateOf = (value) => (typeof value === 'string' && /^r\d+$/.test(value) ? rates.find((rate) => `r${rate.stateId}` === value)?.mathJson : undefined);
    const own = rateOf(expression);
    if (own !== undefined) return own;
    if (!Array.isArray(expression)) return expression;
    const [operator, ...operands] = expression;
    if (top && operator === 'Add' && operands.length) {
        const first = rateOf(operands[0]);
        if (Array.isArray(first) && first[0] === 'Add') return ['Add', ...first.slice(1), ...operands.slice(1).map((operand) => withRates(operand, rates))];
    }
    return [operator, ...operands.map((operand) => withRates(operand, rates))];
}

// The symbols a chain's expression names: states (s<id>), rates (r<id>), parameters (p<id>) and the time (t).
export function derivedSymbols(expression, into = new Set()) {
    if (typeof expression === 'string') into.add(expression);
    else if (Array.isArray(expression)) expression.slice(1).forEach((operand) => derivedSymbols(operand, into));
    return into;
}

// ---- Typesetting ------------------------------------------------------------------------------------------------------------------------
// A level as LaTeX for the card to typeset, read-only: each operation as the editor writes it (src/latexReader.mjs's writeLatex), with the
// brackets a reader of the page needs and no more. A product or sum that is the first factor or term of another is written without its own
// brackets, as it is worked out first anyway (2·x·v is (2·x)·v); a number taken away is written as such (y − 0). `spell(name)` writes a
// symbol (a state's name as the card writes it, a rate with a dot over it).

const functions = { Sin: '\\sin', Cos: '\\cos', Tan: '\\tan', Arcsin: '\\arcsin', Arccos: '\\arccos', Arctan: '\\arctan', Tanh: '\\tanh', Sinh: '\\sinh',
    Cosh: '\\cosh', Exp: '\\exp', Ln: '\\ln', Sign: '\\operatorname{sgn}', Erf: '\\operatorname{erf}', Max: '\\max', Min: '\\min', Arctan2: '\\arctan',
    Arsinh: '\\operatorname{arsinh}', Arcosh: '\\operatorname{arcosh}', Artanh: '\\operatorname{artanh}' };
const comparisons = { Less: '<', LessEqual: '\\le ', Greater: '>', GreaterEqual: '\\ge ', Equal: '=', NotEqual: '\\ne ', EqualWithin: '=', NotEqualWithin: '\\ne ' };
const bracket = (text) => `\\left(${text}\\right)`;
const isOperation = (expression, ...names) => Array.isArray(expression) && names.includes(expression[0]);

function numberLatex(value) {
    const magnitude = Math.abs(value);
    let text = String(magnitude);
    if (/e/i.test(text)) {
        const [mantissa, exponent] = magnitude.toExponential().split('e');
        text = `${mantissa}\\times10^{${Number(exponent)}}`;
    }
    return value < 0 || Object.is(value, -0) ? `-${text}` : text;
}

export function derivedLatex(expression, spell) {
    const write = (operand) => derivedLatex(operand, spell);
    if (typeof expression === 'number') return numberLatex(expression);
    if (typeof expression === 'string') return expression === 'True' ? '\\text{otherwise}' : spell(expression);
    if (!Array.isArray(expression)) return '';
    const [operator, ...operands] = expression;
    const negative = (operand) => typeof operand === 'number' && (operand < 0 || Object.is(operand, -0));
    const taken = (operand) => (negative(operand) || isOperation(operand, 'Add', 'Negate') ? bracket(write(operand)) : write(operand));
    if (functions[operator]) return `${functions[operator]}${bracket(operands.map(write).join(','))}`;
    if (comparisons[operator]) return operands.slice(0, 2).map(write).join(comparisons[operator]);
    switch (operator) {
    case 'Add': return operands.map((operand, index) => {
        if (index === 0) return write(operand);
        if (isOperation(operand, 'Add')) return `+${bracket(write(operand))}`;
        if (negative(operand)) return numberLatex(operand);
        if (isOperation(operand, 'Negate')) return `-${taken(operand[1])}`;
        return `+${write(operand)}`;
    }).join('');
    case 'Negate': return `-${taken(operands[0])}`;
    case 'Multiply': return operands.map((operand, index) => {
        const first = index === 0 && isOperation(operand, 'Multiply');
        const wrap = !first && (negative(operand) || isOperation(operand, 'Add', 'Negate', 'Multiply'));
        return wrap ? bracket(write(operand)) : write(operand);
    }).join('\\cdot ');
    case 'Divide': return `\\frac{${write(operands[0])}}{${write(operands[1])}}`;
    case 'Power': {
        const [base, exponent] = operands;
        const plain = typeof base === 'string' || (typeof base === 'number' && !negative(base)) || isOperation(base, 'Abs', 'Sqrt', 'Floor', 'Ceil', ...Object.keys(functions));
        return `${plain ? write(base) : bracket(write(base))}^{${write(exponent)}}`;
    }
    case 'Sqrt': return `\\sqrt{${write(operands[0])}}`;
    case 'Abs': return `\\left|${write(operands[0])}\\right|`;
    case 'Floor': return `\\left\\lfloor ${write(operands[0])}\\right\\rfloor `;
    case 'Ceil': return `\\left\\lceil ${write(operands[0])}\\right\\rceil `;
    case 'And': return operands.map((operand) => bracket(write(operand))).join('\\land ');
    case 'Or': return operands.map((operand) => bracket(write(operand))).join('\\lor ');
    case 'Not': return `\\lnot${bracket(write(operands[0]))}`;
    case 'Which': {
        const rows = [];
        for (let index = 0; index < operands.length; index += 2) rows.push(`${write(operands[index + 1])}&${write(operands[index])}`);
        return `\\begin{cases}${rows.join('\\\\')}\\end{cases}`;
    }
    default: return `\\operatorname{${operator}}${bracket(operands.map(write).join(','))}`;
    }
}

// Each level's row as the card shows it: { latex (the level = 0), order (how often differentiated), kept (held by the correction, all but
// the last) }, its symbols spelled by `spell`.
export function derivedRows(chain, spell) {
    return chain.levels.map((level, order) => ({ latex: `${derivedLatex(level.shown ?? level.mathJson, spell)}=0`, order, kept: order + 1 < chain.levels.length }));
}

// A row's LaTeX in pieces a narrow card can wrap between: split before each +, − and = outside every brace, bracket and environment, so a
// long level runs on to the next line at a term rather than past its box. A sign that follows another (=−3) stays with its term.
export function derivedTerms(latex) {
    const pieces = [];
    let depth = 0;
    let start = 0;
    let previous = '';
    for (let index = 0; index < latex.length; index += 1) {
        const character = latex[index];
        if (character === '\\') {
            const command = /^\\([a-zA-Z]+|.)/.exec(latex.slice(index))[1];
            if (command === 'left' || command === 'begin') depth += 1;
            else if (command === 'right' || command === 'end') depth -= 1;
            // \left( and \right) count once, by their command, not again by their bracket.
            const delimiter = (command === 'left' || command === 'right') && /^\\[a-zA-Z]+\s*(\\[a-zA-Z]+|\\.|.)/.exec(latex.slice(index));
            index += (delimiter ? delimiter[0].length : command.length + 1) - 1;
            previous = 'x';
            continue;
        }
        if (character === '{' || character === '(' || character === '[') depth += 1;
        else if (character === '}' || character === ')' || character === ']') depth -= 1;
        else if (depth === 0 && '+-='.includes(character) && index > start && !'+-='.includes(previous)) {
            pieces.push(latex.slice(start, index));
            start = index;
        }
        if (character.trim()) previous = character;
    }
    pieces.push(latex.slice(start));
    return pieces;
}

