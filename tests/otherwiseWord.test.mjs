/* Copyright © 2026 Zenin Easa Panthakkalakath */

import test from 'node:test';
import assert from 'node:assert/strict';
import { otherwiseShown, otherwiseStored } from '../src/otherwiseWord.mjs';
import { readLatex } from '../src/latexReader.mjs';

const kept = '\\begin{cases} -e\\,v & v > 0 \\\\ 0 & \\text{otherwise} \\end{cases}';

test('a cases expression shows the language\'s word for otherwise, and keeps the English word when read back', () => {
    for (const word of ['sonst', 'それ以外', 'sinon', 'altrimenti']) {
        const shown = otherwiseShown(kept, word);
        assert.equal(shown, kept.replace('\\text{otherwise}', `\\text{${word}}`));
        assert.equal(otherwiseStored(shown, word), kept, word);
    }
    // MathLive writes the word back without the spaces the file had.
    assert.equal(otherwiseStored('0 & \\text{ sonst }', 'sonst'), '0 & \\text{otherwise}');
});

test('in English, or with no word, nothing changes; other text is left alone', () => {
    assert.equal(otherwiseShown(kept, 'otherwise'), kept);
    assert.equal(otherwiseStored(kept, ''), kept);
    assert.equal(otherwiseShown(null, 'sonst'), null);
    assert.equal(otherwiseStored('\\text{sonstwie}', 'sonst'), '\\text{sonstwie}', 'only the word alone');
    assert.equal(otherwiseShown('\\text{otherwise or}', 'sonst'), '\\text{otherwise or}');
    assert.equal(otherwiseStored('\\text{a.b}', 'a.b'), '\\text{otherwise}', 'a word with a dot is matched as it is written');
    assert.equal(otherwiseStored('\\text{axb}', 'a.b'), '\\text{axb}');
});

test('what is read back from a field is what the reader takes', () => {
    const bindings = [{ kind: 'parameter', symbol: 'e' }, { kind: 'state', symbol: 'v' }];
    const read = (latex) => readLatex(latex, bindings);
    assert.equal(read(kept).valid, true, JSON.stringify(read(kept)));
    assert.deepEqual(read(otherwiseStored(otherwiseShown(kept, 'sonst'), 'sonst')), read(kept));
    // Shown as it is, the language's word is not one the reader takes as the last case's.
    assert.notEqual(read(otherwiseShown(kept, 'sonst')).valid, true);
});
