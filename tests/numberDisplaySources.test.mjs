// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// docs/proposals/numberDisplay.md: every number the app only shows goes through src/renderer/valueFormat.mjs, so it is written one
// way, with the Digits shown setting's digits and every digit on demand. A window's code that rounds a number itself, with toPrecision or
// toExponential, says why on that line or the one before it, after "number-display:": a field's value (which a person edits, kept
// exact), data handed on rather than shown, a duration, a size or a share, a difference or an error measure written to a few figures,
// a coefficient in LaTeX. Anything else is a number shown its own way, which this test refuses. toFixed is not looked at: in these
// windows it draws (SVG coordinates) or writes durations and sizes.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');
const windows = ['src/renderer', 'src/twinWindow', 'src/providerEditor', 'src/exampleGuide', 'src/documentViewer'];
const exempt = new Set(['src/renderer/valueFormat.mjs']);

test('no window rounds a number for showing it except through the shared formatter, or says why', async () => {
    const problems = [];
    for (const folder of windows) {
        let entries;
        try { entries = await readdir(join(root, folder)); } catch { continue; }
        for (const name of entries.filter((entry) => entry.endsWith('.mjs'))) {
            const file = `${folder}/${name}`;
            if (exempt.has(file)) continue;
            const lines = (await readFile(join(root, file), 'utf8')).split('\n');
            lines.forEach((line, index) => {
                if (!/\.to(?:Precision|Exponential)\(/.test(line)) return;
                if (line.includes('number-display:') || lines[index - 1]?.includes('number-display:')) return;
                problems.push(`${relative(root, join(root, file))}:${index + 1}: ${line.trim().slice(0, 120)}`);
            });
        }
    }
    assert.deepEqual(problems, [], 'Show the number through displayNumber or formatStateNumber (src/renderer/valueFormat.mjs), or say why after "number-display:".');
});
