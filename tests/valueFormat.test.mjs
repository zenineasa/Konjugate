// Copyright © 2026-2027 Zenin Easa Panthakkalakath

import assert from 'node:assert/strict';
import test from 'node:test';
import { setLanguage } from '../src/i18n.mjs';
import { defaultDigits, digitsShown, displayNumber, exactNumberText, formatStateNumber, onDigitsShownChange, plotSeparators, setDigitsShown, shownNumberHtml, shownUnit, stateValueText, validDigits } from '../src/renderer/valueFormat.mjs';

// docs/proposals/numberDisplay.md: every number only shown is written one way, with every digit on demand.

test('a shown number has the setting\'s significant digits, 6 by default, and scientific notation where too small or too large', () => {
    assert.equal(digitsShown(), defaultDigits);
    assert.equal(formatStateNumber(0), '0');
    assert.equal(formatStateNumber(20), '20');
    assert.equal(formatStateNumber(293.15), '293.15');
    assert.equal(formatStateNumber(295.34999999999997), '295.35');
    assert.equal(formatStateNumber(-12.3456789), '-12.3457');
    assert.equal(formatStateNumber(123456.7), '123457');
    assert.equal(formatStateNumber(0.0012345678), '0.00123457');
    assert.equal(formatStateNumber(0.001), '0.001');
    // Every digit the engine holds was once written out; now the mantissa has the setting's digits.
    assert.equal(formatStateNumber(0.000010693069306930694), '1.06931 × 10⁻⁵');
    assert.equal(formatStateNumber(-0.00001), '-1 × 10⁻⁵');
    assert.equal(formatStateNumber(12345678), '1.23457 × 10⁷');
    assert.equal(formatStateNumber(1e100), '1 × 10¹⁰⁰');
    assert.equal(formatStateNumber(5e-324), '4.94066 × 10⁻³²⁴');
    assert.equal(formatStateNumber(NaN), 'NaN');
    assert.equal(formatStateNumber(Infinity), 'Infinity');
    assert.equal(formatStateNumber(-Infinity), '-Infinity');
    // Rounding that carries a number to a million writes it as a number that size is written.
    assert.equal(formatStateNumber(999999.7), '1 × 10⁶');
    assert.equal(formatStateNumber(-999999.7), '-1 × 10⁶');
    assert.equal(formatStateNumber(0.0009999999), '0.001');
});

test('a caller may ask for its own digits, from 1 to 17', () => {
    assert.equal(formatStateNumber(0.0123456, 2), '0.012');
    assert.equal(formatStateNumber(Math.PI, 1), '3');
    assert.equal(formatStateNumber(0.1 + 0.2, 17), '0.30000000000000004');
    assert.equal(formatStateNumber(Math.PI, 40), '3.141592653589793');
});

test('the exact value is every digit, and reads back as the same number', () => {
    for (const value of [295.34999999999997, 0.1 + 0.2, 1e-7, -273.15, 123456789.123, 5e-324, 1.7976931348623157e308]) {
        const { exact, copy } = displayNumber(value);
        assert.equal(Number(exact), value);
        assert.equal(Number(copy), value);
    }
    assert.equal(exactNumberText(1e-7), '1e-7');
});

test('the shown text and its exact value carry the unit; the copy has neither unit nor the language\'s separator', () => {
    assert.deepEqual(stateValueText(0.000010693069306930694, 'pallets'), { text: '1.06931 × 10⁻⁵ pallets', exact: '0.000010693069306930694 pallets' });
    assert.deepEqual(stateValueText(20), { text: '20', exact: '20' });
    assert.deepEqual(displayNumber(295.34999999999997, { unit: 'K' }), { text: '295.35 K', exact: '295.34999999999997 K', copy: '295.34999999999997' });
});

// The bug hunt: an FMU's dimensionless output, whose unit it says as "1", was written "0.533333 1" on its node's label.
test('a dimensionless quantity, unit "1", is written with no unit after its number; any other unit is kept', () => {
    assert.deepEqual(stateValueText(0.5333333, '1'), { text: '0.533333', exact: '0.5333333' });
    assert.deepEqual(stateValueText(0, ' 1 '), { text: '0', exact: '0' });
    assert.deepEqual(stateValueText(2, '1/K'), { text: '2 1/K', exact: '2 1/K' });
    assert.equal(shownUnit('degC'), 'degC');
    assert.equal(shownUnit(undefined), '');
});

test('the setting is a whole number from 3 to 15; anything else is the default, and a change reaches every listener', () => {
    assert.equal(validDigits('4'), 4);
    for (const wrong of [2, 16, 4.5, 'six', null, undefined, '']) assert.equal(validDigits(wrong), defaultDigits);
    const heard = [];
    const stop = onDigitsShownChange((digits) => heard.push(digits));
    try {
        assert.equal(setDigitsShown(3), 3);
        assert.equal(formatStateNumber(295.34999999999997), '295');
        assert.equal(formatStateNumber(0.000010693069306930694), '1.07 × 10⁻⁵');
        assert.deepEqual(displayNumber(295.34999999999997, { unit: 'K' }), { text: '295 K', exact: '295.34999999999997 K', copy: '295.34999999999997' });
        assert.equal(setDigitsShown(15), 15);
        assert.equal(formatStateNumber(0.1 + 0.2), '0.3');
        assert.equal(formatStateNumber(295.34999999999997), '295.35');
        assert.equal(setDigitsShown(99), defaultDigits);
        assert.deepEqual(heard, [3, 15, defaultDigits]);
    } finally {
        stop();
        setDigitsShown(defaultDigits);
    }
});

test('in German a shown number, its exact value and a plot write a decimal comma; the copy keeps a dot', () => {
    setLanguage('de');
    try {
        assert.equal(formatStateNumber(295.34999999999997), '295,35');
        assert.equal(formatStateNumber(0.000010693069306930694), '1,06931 × 10⁻⁵');
        assert.deepEqual(displayNumber(295.34999999999997, { unit: 'K' }), { text: '295,35 K', exact: '295,34999999999997 K', copy: '295.34999999999997' });
        assert.equal(plotSeparators()[0], ',');
    } finally {
        setLanguage('en');
    }
    assert.equal(plotSeparators(), '.,');
});

test('a shown number\'s markup carries its exact value for the tooltip, the screen reader and copying, unless it is already exact', () => {
    assert.equal(shownNumberHtml(20, 'K'), '20 K');
    assert.equal(shownNumberHtml(295.34999999999997, 'K'),
        '<span class="shownNumber" tabindex="0" title="295.34999999999997 K" aria-description="295.34999999999997 K" data-copy="295.34999999999997">295.35 K</span>');
    assert.equal(shownNumberHtml(1.23456789, '<b>'), '<span class="shownNumber" tabindex="0" title="1.23456789 &lt;b&gt;" aria-description="1.23456789 &lt;b&gt;" data-copy="1.23456789">1.23457 &lt;b&gt;</span>');
});
