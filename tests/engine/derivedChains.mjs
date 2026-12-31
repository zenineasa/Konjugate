/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What the card's "How it's solved" shows is exactly what the engine solves (docs/proposals/algebraicConstraints.md, Higher index, stage 7:
// nothing is solved that the person cannot read). The engine is the one source of the derived equations: its constraintIndexReduced
// finding carries every level of each reduced condition or balance (engine/src/indexReduction.cpp, DerivedChain), and the card typesets
// those (src/derivedChains.mjs). For the Cartesian pendulum, the slider-crank, Andrews' squeezer and the ideal-gear drive train, each chain:
//
//   - its rows, with the rates written as their own symbols put back (withRates), are the levels the engine keeps, operation for operation,
//     and the card makes one row per level, the last tagged as the one that finds a value, every other as kept by correction;
//   - its levels are, operation for operation, those code export derives on its own (src/constraintExport.mjs's reducer, the export's twin
//     of the engine's, whose exports the export suites check against the engine's runs);
//   - its levels, evaluated at every sample of a run of the example, hold: each kept level to the correction's threshold and the last to
//     the instant solve's, so they are the equations the run kept, not only equations of the same shape.
//
//   node tests/engine/derivedChains.mjs [engine]

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { decodeProjectBundle, encodeProjectFile } from '../../src/projectFile.mjs';
import { decodeValidationReport } from '../../src/reportProtocol.mjs';
import { derivedChainMoves, derivedChainsOf, derivedRows, derivedSymbols, withRates } from '../../src/derivedChains.mjs';
import { buildModel } from '../../src/codeExport.mjs';
import { mathJsonOfNode } from '../../src/constraintExport.mjs';

const root = join(import.meta.dirname, '..', '..');
const engine = process.argv[2] ?? join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
const options = { applicationPath: root, resourcesPath: '', packaged: false };
const ok = (line) => console.log(`ok - ${line}`);

async function example(name) {
    return JSON.parse((await decodeProjectBundle(await readFile(join(root, 'examples', name)))).content);
}

async function chainsOf(document, directory) {
    await writeFile(join(directory, 'model.kjt'), await encodeProjectFile(JSON.stringify(document)));
    const validated = spawnSync(engine, ['validate', join(directory, 'model.kjt'), '--report', join(directory, 'model.report')]);
    assert.equal(validated.status, 0, String(validated.stderr));
    return derivedChainsOf(decodeValidationReport(await readFile(join(directory, 'model.report'))).issues);
}

// Code export's own derivation, in the engine's symbols: each level of each reduced equation, by its label.
function exportedLevels(document) {
    const model = buildModel(structuredClone(document), { wholeModel: true });
    const reduction = model.instant?.reduction;
    assert.ok(reduction, 'Code export reduces the model too.');
    const stateIdOf = new Map([...model.stateRecord.values()].map((record) => [record.globalIndex, Number(record.state.id)]));
    const named = (key) => {
        if (key === 'gt') return 't';
        if (key.startsWith('gp')) return `p${reduction.info.get(key).parameter.id}`;
        if (/^g\d+$/.test(key)) return `s${stateIdOf.get(Number(key.slice(1)))}`;
        return key;
    };
    const engineForm = (expression) => {
        if (Array.isArray(expression)) return [expression[0], ...expression.slice(1).map(engineForm)];
        if (typeof expression === 'string' && expression !== 'True' && expression !== 'False' && !Number.isNaN(Number(expression))) return Number(expression);
        return typeof expression === 'string' ? named(expression) : expression;
    };
    const levels = new Map(reduction.equationLabels.map((label) => [label, []]));
    for (const derived of reduction.derived) levels.get(reduction.equationLabels[derived.equation])[derived.level] = engineForm(mathJsonOfNode(derived.value));
    for (const plan of model.nodePlans) {
        for (const part of plan.residualParts ?? []) {
            if (!part.reduced) continue;
            const label = part.entityLabel.replace(/, reduced$/, '');
            levels.get(label).push(engineForm(part.mathJson));
        }
    }
    return levels;
}

// A level's value at a sample: its states, the time and the document's parameters.
function parameterValues(document) {
    const values = new Map();
    const keep = (list) => { for (const parameter of list ?? []) values.set(Number(parameter.id), Number(parameter.value)); };
    for (const node of document.nodes ?? []) {
        for (const term of node.sourceTerms ?? []) keep(term.parameters);
        for (const condition of node.conditions ?? []) keep(condition.parameters);
    }
    for (const edge of document.edges ?? []) keep(edge.parameters);
    keep(document.sharedParameters);
    return values;
}
const functions = { Sin: Math.sin, Cos: Math.cos, Tan: Math.tan, Arcsin: Math.asin, Arccos: Math.acos, Arctan: Math.atan, Tanh: Math.tanh, Sinh: Math.sinh,
    Cosh: Math.cosh, Exp: Math.exp, Ln: Math.log, Sqrt: Math.sqrt, Abs: Math.abs, Sign: Math.sign, Floor: Math.floor, Ceil: Math.ceil, Arctan2: Math.atan2 };
function evaluate(expression, read) {
    if (typeof expression === 'number') return expression;
    if (typeof expression === 'string') return expression === 'True' ? 1 : read(expression);
    const [operator, ...operands] = expression;
    if (operator === 'Which') {
        for (let index = 0; index < operands.length; index += 2) if (evaluate(operands[index], read)) return evaluate(operands[index + 1], read);
        return Number.NaN;
    }
    const values = operands.map((operand) => evaluate(operand, read));
    switch (operator) {
    case 'Add': return values.reduce((sum, value) => sum + value);
    case 'Multiply': return values.reduce((product, value) => product * value);
    case 'Negate': return -values[0];
    case 'Divide': return values[0] / values[1];
    case 'Power': return values[0] ** values[1];
    case 'Min': return Math.min(...values);
    case 'Max': return Math.max(...values);
    case 'Less': return Number(values[0] < values[1]);
    case 'LessEqual': return Number(values[0] <= values[1]);
    case 'Greater': return Number(values[0] > values[1]);
    case 'GreaterEqual': return Number(values[0] >= values[1]);
    default:
        if (functions[operator]) return functions[operator](...values);
        throw new Error(`No evaluation for ${operator}.`);
    }
}
// A level's terms' sizes: what its value is measured against (a sum of large terms holds to rounding of their size, not of zero).
function magnitude(expression, read) {
    if (Array.isArray(expression) && expression[0] === 'Add') return Math.max(...expression.slice(1).map((operand) => Math.abs(evaluate(operand, read))));
    return Math.abs(evaluate(expression, read));
}

const directory = await mkdtemp(join(tmpdir(), 'konjugate-derived-'));
try {
    const cases = [
        ['cartesianPendulum.kjt', 1, [3]],
        ['sliderCrank.kjt', 3, [3, 3, 3]],
        ['andrewsSqueezer.kjt', 6, [3, 3, 3, 3, 3, 3]],
        ['idealGearDriveTrain.kjt', 1, [2]]
    ];
    for (const [name, count, indexes] of cases) {
        const document = await example(name);
        const chains = [...(await chainsOf(document, directory)).values()];
        assert.equal(chains.length, count, `${name}: ${chains.length} chains`);
        assert.deepEqual(chains.map((chain) => chain.levels.length).sort(), [...indexes].sort(), `${name}: the indexes`);
        // The rows are the levels the engine keeps, and the card shows one each.
        let rated = 0;
        for (const chain of chains) {
            chain.levels.forEach((level, order) => {
                assert.deepEqual(withRates(level.shown, chain.rates, true), level.mathJson, `${name}, ${chain.label}, level ${order}: the row with its rates put back is the level`);
                for (const symbol of derivedSymbols(level.shown)) {
                    if (symbol.startsWith('r')) assert.ok(chain.rates.some((rate) => `r${rate.stateId}` === symbol), `${name}: ${symbol} has its rate`);
                }
            });
            rated += chain.rates.length;
            const rows = derivedRows(chain, (symbol) => symbol);
            assert.equal(rows.length, chain.levels.length);
            assert.deepEqual(rows.map((row) => row.kept), chain.levels.map((_, order) => order + 1 < chain.levels.length), `${name}: the last row finds, the others are kept`);
            assert.ok(chain.levels.slice(0, -1).every((level) => level.moves.length) && chain.levels.at(-1).moves.length === 0, `${name}: every kept level moves states, the last none`);
            assert.ok(derivedChainMoves(chain).length > 0);
        }
        // Code export derives the same levels on its own.
        const exported = exportedLevels(document);
        for (const chain of chains) assert.deepEqual(chain.levels.map((level) => level.mathJson), exported.get(chain.label), `${name}, ${chain.label}: code export derives the same levels`);
        // A run of the example keeps them: each level, evaluated at every sample, holds.
        const active = document.runConfigurations.find((run) => run.id === document.activeRunConfigurationId) ?? document.runConfigurations[0];
        const outcome = await runWithEngine(JSON.stringify(document), { pacing: { mode: 'fastest' }, ...active, targetTime: Math.min(active.targetTime, name === 'andrewsSqueezer.kjt' ? 0.03 : 1) }, options);
        assert.ok(outcome.result, String(outcome.error ?? outcome.diagnostics));
        const parameters = parameterValues(document);
        const worst = { kept: 0, solved: 0 };
        for (const sample of outcome.result.samples) {
            const states = new Map(sample.states.map((entry) => [Number(entry.stateId), entry.value]));
            const read = (symbol) => {
                if (symbol === 't') return sample.time;
                const id = Number(symbol.slice(1));
                const value = symbol[0] === 's' ? states.get(id) : parameters.get(id);
                assert.ok(Number.isFinite(value), `${name}: ${symbol} at t = ${sample.time}`);
                return value;
            };
            for (const chain of chains) {
                chain.levels.forEach((level, order) => {
                    const scale = Math.max(1, magnitude(level.mathJson, read));
                    const size = Math.abs(evaluate(level.mathJson, read)) / scale;
                    const kind = order + 1 < chain.levels.length ? 'kept' : 'solved';
                    worst[kind] = Math.max(worst[kind], size);
                });
            }
        }
        // The kept levels to the correction's threshold over the states' tolerances; the solved level to the instant solve's.
        assert.ok(worst.kept < 1e-7, `${name}: a kept level is off by ${worst.kept}`);
        assert.ok(worst.solved < 1e-8, `${name}: the solved level is off by ${worst.solved}`);
        ok(`${name}: ${chains.length} chain(s), index ${Math.max(...indexes)}, ${rated} rate(s) written by name; the rows are the levels the engine keeps, code export derives the same, and a run holds them (kept ${worst.kept.toExponential(1)}, solved ${worst.solved.toExponential(1)}, relative)`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
