/* Copyright © 2026 Zenin Easa Panthakkalakath */

// "otherwise" in a cases expression, in the person's language. A model's LaTeX keeps \text{otherwise}: the reader (src/latexReader.mjs)
// takes it as the last case's word, and files are the same in every language. What is shown, typeset or in an equation field, says the
// language's own word for it (cards.equation.otherwise), and what is read back from a field has the English word again. Pure functions.

const escapeForPattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// LaTeX as shown, the language's `word` in place of \text{otherwise}.
export function otherwiseShown(latex, word) {
    if (typeof latex !== 'string' || !word || word === 'otherwise') return latex;
    return latex.replace(/\\text\{\s*otherwise\s*\}/g, `\\text{${word}}`);
}

// LaTeX as kept, read back from what was shown: the language's `word`, alone in a \text{}, is \text{otherwise} again.
export function otherwiseStored(latex, word) {
    if (typeof latex !== 'string' || !word || word === 'otherwise') return latex;
    return latex.replace(new RegExp(`\\\\text\\{\\s*${escapeForPattern(word)}\\s*\\}`, 'g'), '\\text{otherwise}');
}
