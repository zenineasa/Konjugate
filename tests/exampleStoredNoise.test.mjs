// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// docs/proposals/numberDisplay.md, decision 8: a field shows the value it holds digit for digit, so a value an example stores with
// floating-point noise (295.34999999999997, which 22.2 + 273.15 gives, where 295.35 was meant) is shown so to everyone who opens it.
// Every bundled example's values a person sees in a field (a parameter's value, a state's start, a port's start, a range's ends) are
// checked: a number written with 16 or more significant digits that a decimal of at most 10 matches within 10⁻¹² of its size is noise,
// to be fixed where the example is built. What no field shows is left out: meshes and appearances, fitted equations and their
// coefficients (computed, not meant), and equations' MathJSON (the LaTeX is what is shown, and the engine runs the MathJSON as read).

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import test from 'node:test';
import { decodeProjectFile } from '../src/projectFile.mjs';

const examples = join(import.meta.dirname, '..', 'examples');
const fieldKeys = new Set(['value', 'initialValue', 'startValue', 'start', 'minimum', 'maximum']);
const notShown = new Set(['appearance', 'fitted', 'mathJson', 'expressionModel', 'coefficients', 'mesh']);

// The short decimal a noisy number stands for, or null when it is not noise.
export function meantDecimal(number) {
    if (!Number.isFinite(number) || Number.isInteger(number)) return null;
    const digits = String(Math.abs(number)).replace(/e.*$/, '').replace('.', '').replace(/^0+/, '');
    if (digits.length < 16) return null;
    for (let precision = 1; precision <= 10; precision += 1) {
        const decimal = Number(number.toPrecision(precision));
        if (Math.abs(decimal - number) <= 1e-12 * Math.abs(number)) return decimal;
    }
    return null;
}

async function projectFiles(directory) {
    const found = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) found.push(...await projectFiles(path));
        else if (/\.kj[tp]$/.test(entry.name)) found.push(path);
    }
    return found;
}

function noisyFields(document) {
    const found = [];
    const visit = (value, path, key) => {
        if (notShown.has(key)) return;
        if (typeof value === 'number') {
            const decimal = fieldKeys.has(key) ? meantDecimal(value) : null;
            if (decimal !== null) found.push(`${path}: ${value}, meant ${decimal}`);
        } else if (Array.isArray(value)) {
            value.forEach((item, index) => visit(item, `${path}[${index}]`, key));
        } else if (value && typeof value === 'object') {
            for (const [name, item] of Object.entries(value)) visit(item, `${path}.${name}`, name);
        }
    };
    visit(document, '', '');
    return found;
}

test('noise is told from a number meant with its digits', () => {
    assert.equal(meantDecimal(22.2 + 273.15), 295.35);
    assert.equal(meantDecimal(0.1 + 0.2), 0.3);
    assert.equal(meantDecimal(390.00000000000057), 390);
    assert.equal(meantDecimal(295.35), null);
    assert.equal(meantDecimal(Math.PI), null);
    assert.equal(meantDecimal(1 / 3), null);
    assert.equal(meantDecimal(300), null);
});

test('no bundled example stores a value a field shows with floating-point noise', async () => {
    const files = await projectFiles(examples);
    assert.ok(files.length >= 40, `Only ${files.length} examples were found.`);
    const problems = [];
    for (const file of files) {
        const document = JSON.parse(await decodeProjectFile(await readFile(file)));
        for (const field of noisyFields(document)) problems.push(`${relative(examples, file)} ${field}`);
    }
    assert.deepEqual(problems, [], 'Fix each where its example is built, then record its digest and round-trip save again.');
});
