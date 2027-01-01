/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// A tuning objective written in the equation editor is LaTeX, like every other formula, and the engine reads it as text
// (engine/include/fittingObjective.hpp). This is the one place the two meet: the LaTeX is read by the same reader as an equation
// (src/latexReader.mjs, which reads a run's summaries when asked to), then its MathJSON is written out as the engine's text. What the text means (and whether it is a
// single number at all) is decided by the engine alone, so this only translates and never judges.
//
// How a summary over the run is written in the editor:
//   the value at the end   \lim_{t\to T}\left(x\right)   (what x approaches as t reaches the end of the run, T)
//   the highest / lowest   \max\left(x\right)   \min\left(x\right)
//   the average            \operatorname{mean}\left(x\right)
//   the total over time    \int_{0}^{T}x\,dt        (T is the end of the run)

import { latexForBinding, validateEquationLatex } from './equationModel.mjs';
import { t } from './i18n.mjs';
import { formatStateNumber } from './renderer/valueFormat.mjs';

// i18n-ignore-start: a summary's label is what it writes in the objective; its title and the integral's label are shown through
// t('tuning.summary.<id>') and t('tuning.summaryLabel.integral')
export const objectiveSummaries = Object.freeze([
    { id: 'final', label: 'final', title: 'The value at the end of the run', template: '\\lim_{t\\to T}\\left(#@\\right)', text: 'final' },
    { id: 'max', label: 'max', title: 'The highest value reached', template: '\\max\\left(#@\\right)', text: 'max' },
    { id: 'min', label: 'min', title: 'The lowest value reached', template: '\\min\\left(#@\\right)', text: 'min' },
    { id: 'mean', label: 'mean', title: 'The average over the run', template: '\\operatorname{mean}\\left(#@\\right)', text: 'mean' },
    { id: 'integral', label: '∫ over the run', title: 'The total over the run: the value added up over time, in its unit times seconds', template: '\\int_{0}^{T}#@\\,dt', text: 'integral' }
]);
// i18n-ignore-end

const functionNames = { Sqrt: 'sqrt', Abs: 'abs', Exp: 'exp', Ln: 'ln', Sin: 'sin', Cos: 'cos', Tan: 'tan' };
const binaryOperators = { Add: '+', Multiply: '*' };

class ObjectiveTextError extends Error {}

function write(expression, names) {
    if (typeof expression === 'number') {
        if (!Number.isFinite(expression)) throw new ObjectiveTextError(t('objective.error.notFinite'));
        return expression < 0 ? `(${expression})` : String(expression);
    }
    if (typeof expression === 'string') {
        if (!names.has(expression)) throw new ObjectiveTextError(t('objective.error.endOnlyInIntegral', { name: expression }));
        return expression;
    }
    if (!Array.isArray(expression)) throw new ObjectiveTextError(t('objective.error.notFormula'));
    const [operator, ...operands] = expression;
    const each = () => operands.map((operand) => write(operand, names));
    if (binaryOperators[operator]) return `(${each().join(` ${binaryOperators[operator]} `)})`;
    if (functionNames[operator]) return `${functionNames[operator]}(${each().join(', ')})`;
    switch (operator) {
    case 'Negate': return `(-${write(operands[0], names)})`;
    case 'Divide': return `(${write(operands[0], names)} / ${write(operands[1], names)})`;
    case 'Power': return `(${write(operands[0], names)} ^ ${write(operands[1], names)})`;
    case 'Max':
    case 'Min':
        if (operands.length !== 1) throw new ObjectiveTextError(t(operator === 'Max' ? 'objective.error.maxOneExpression' : 'objective.error.minOneExpression'));
        return `${operator === 'Max' ? 'max' : 'min'}(${write(operands[0], names)})`;
    case 'Mean': return `mean(${write(operands[0], names)})`;
    // The reader gives a limit as t reaches T as Final, and an integral from 0 to T as Integrate, and refuses any other.
    case 'Final': return `final(${write(operands[0], names)})`;
    case 'Integrate': return `integral(${write(operands[0], names)})`;
    default: throw new ObjectiveTextError(t('objective.error.cannotUse', { operator }));
    }
}

// What an objective computes, in words (docs/proposals/tuningEditorsAndPrograms.md, "What the objective looks like in it"): "the total
// over the run of the squared difference between Water tank · Temperature and 320, plus 0.1 × k²". Written from the same MathJSON the
// engine's text is written from, after that has succeeded, so it describes exactly what will be run; `labels` maps a name to how people
// call it. Sums read left to right as the reader orders them, and an argument that is itself a sum is put in brackets, so "the total
// over the run of (a plus b)" and "the total over the run of a, plus b" cannot be confused.
//
// Each piece is a whole message, told the place it stands in (`form`), so a language can inflect it there: "of" after a word such as
// "the average" (it carries the "of" itself, so French writes "du carré", German "des Quadrats"), "between" in a difference (German's
// dative), "by" after "divided by" (German's accusative), and "other" anywhere else. A piece that starts with what it is given (x at the
// end of the run, x divided by y) hands its own place on to it.
const superscripts = { 2: '²', 3: '³' };
const numberWords = (value) => formatStateNumber(value);
const isNegative = (expression) => (typeof expression === 'number' && expression < 0) || (Array.isArray(expression) && expression[0] === 'Negate');
const positive = (expression) => (typeof expression === 'number' ? -expression : expression[1]);
const isSimple = (expression) => typeof expression === 'number' || typeof expression === 'string';
// A name, a number, a product or a bracketed sum, in its place: "of k" where a piece takes it as its "of".
const term = (text, form) => t('objective.words.term', { term: text, form });
// The functions read "the sine of x", "the square of x", ...: what they are given is their "of".
const ofPieces = { Sqrt: 'squareRoot', Abs: 'size', Exp: null, Ln: 'ln', Sin: 'sin', Cos: 'cos', Tan: 'tan', Max: 'highest', Min: 'lowest', Mean: 'average', Integrate: 'total' };

function describe(expression, labels, form = 'other') {
    if (typeof expression === 'number') return term(expression < 0 ? t('objective.words.minusValue', { value: numberWords(-expression) }) : numberWords(expression), form);
    if (typeof expression === 'string') return term(labels.get(expression) ?? expression, form);
    const [operator, ...operands] = expression;
    // An argument: a sum or a difference in brackets, anything else as it reads, in the place it is given.
    const argument = (operand, place) => (Array.isArray(operand) && operand[0] === 'Add' ? term(`(${describe(operand, labels)})`, place) : describe(operand, labels, place));
    switch (operator) {
    case 'Add': {
        // A comma between terms only when one of them is more than a name or a number, minus or not.
        const compound = operands.some((operand) => !isSimple(isNegative(operand) ? positive(operand) : operand));
        // A sum reads from a term that is added, when there is one: "a, minus b" rather than "minus b, plus a".
        const first = operands.findIndex((operand) => !isNegative(operand));
        const ordered = first > 0 ? [operands[first], ...operands.filter((_, index) => index !== first)] : operands;
        return term(ordered.map((operand, index) => {
            if (index === 0) return describe(operand, labels);
            const added = argument(isNegative(operand) ? positive(operand) : operand);
            return `${compound ? ', ' : ' '}${t(isNegative(operand) ? 'objective.words.minusTerm' : 'objective.words.plusTerm', { term: added })}`;
        }).join(''), form);
    }
    case 'Multiply': return term(operands.map((operand) => argument(operand)).join(' × '), form);
    case 'Divide': return typeof operands[0] === 'number' && typeof operands[1] === 'number'
        ? term(`${numberWords(operands[0])}/${numberWords(operands[1])}`, form)
        : t('objective.words.dividedBy', { a: argument(operands[0], form), b: argument(operands[1], 'by'), form });
    case 'Negate': return term(t('objective.words.minusTerm', { term: argument(operands[0]) }), form);
    case 'Power': {
        const [base, exponent] = operands;
        // (a − b)², whichever order they were written in.
        if (exponent === 2 && Array.isArray(base) && base[0] === 'Add' && base.length === 3 && isNegative(base[1]) !== isNegative(base[2])) {
            const [added, taken] = isNegative(base[2]) ? [base[1], base[2]] : [base[2], base[1]];
            return t('objective.words.squaredDifference', { a: argument(added, 'between'), b: argument(positive(taken), 'between'), form });
        }
        // k², but not "Heater · gain²", where the square would seem to belong to the last word only.
        if (superscripts[exponent] && isSimple(base) && !(typeof base === 'number' && base < 0) && !describe(base, labels).includes(' ')) return term(`${describe(base, labels)}${superscripts[exponent]}`, form);
        if (exponent === 2) return t('objective.words.square', { a: argument(base, 'of'), form });
        if (exponent === 3) return t('objective.words.cube', { a: argument(base, 'of'), form });
        if (exponent === 0.5) return t('objective.words.squareRoot', { a: argument(base, 'of'), form });
        return t('objective.words.power', { a: argument(base, form), b: argument(exponent), form });
    }
    case 'Exp': return t('objective.words.exp', { a: argument(operands[0]), form });
    case 'Final': return t('objective.words.atEnd', { a: argument(operands[0], form), form });
    default:
        if (ofPieces[operator]) return t(`objective.words.${ofPieces[operator]}`, { a: argument(operands[0], 'of'), form });
        return operator;
    }
}

// `(a + b)` is `a + b`, but `(a) + (b)` keeps its brackets: the first one only when the bracket at the start closes at the very end.
function withoutOuterBrackets(text) {
    if (!text.startsWith('(') || !text.endsWith(')')) return text;
    let depth = 0;
    for (let index = 0; index < text.length - 1; index += 1) {
        if (text[index] === '(') depth += 1;
        else if (text[index] === ')') depth -= 1;
        if (depth === 0) return text;
    }
    return text.slice(1, -1);
}

// The engine's text for a LaTeX objective, and what it computes in words, or why it cannot be made. `names` are the names the objective
// may use; `labels`, a Map from a name to how people call it, is for the sentence only.
export function latexToObjectiveText(latex, names, labels = new Map()) {
    const known = new Set(names);
    const validation = validateEquationLatex(latex, names.map((symbol) => ({ symbol })), { extraSymbols: ['T', 't'], objective: true });
    if (!validation.valid) return { valid: false, text: null, errors: validation.errors };
    try {
        const text = write(validation.mathJson, known);
        return { valid: true, text: withoutOuterBrackets(text), sentence: describe(validation.mathJson, labels), errors: [] };
    } catch (error) {
        if (error instanceof ObjectiveTextError) return { valid: false, text: null, errors: [error.message] };
        throw error;
    }
}

// How a name is written in the editor: as any other symbol is.
export const objectiveNameLatex = (name) => latexForBinding({ symbol: name });
