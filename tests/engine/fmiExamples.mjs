/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The example FMUs of the FMI compatibility page (examples/fmi/README.md), checked end to end (a release check,
// scripts/runReleaseChecks.mjs). For each example, in its FMI 2.0 folder and its FMI 3.0 one (examples/fmi/3.0/):
//
//   1. the engine is run again on the example's project and must give its committed reference result ({Model_Name}_ref.csv);
//   2. the FMU is exported again with today's exporter (needs a C++ compiler) and its modelDescription.xml must be the committed one;
//   3. FMPy (an independent FMI tool, and one of the validators fmi-standard.org/validation lists) validates the committed FMU and
//      the fresh one, and simulates each with the example's _ref.opt; both must give the reference result. The committed FMU is
//      simulated only where its binary runs (it carries the binary of the computer that generated it; see Readme.txt).
//
// A Model Exchange example (examples/fmi/ModelExchange/, examples/fmi/3.0/ModelExchange/) is integrated by the host, so in 3. FMPy
// simulates it as Model Exchange under CVODE at a relative tolerance of 1e-10, and every output at every sample time must come within
// 1e-6 of the reference result (relative to the value, or absolute below 1; the samples FMPy adds at events are passed over). FMPy has
// CVODE on Apple Silicon only from 0.3.32 on: KONJUGATE_FMPY_PYTHON names a Python with such an FMPy; without it, PYTHON's FMPy is used
// if it has CVODE, and otherwise the Model Exchange simulations are skipped, and said (PYTHON's FMPy still validates them).
//
// tests/fmiExamples.test.mjs checks the files' format and the exporter's code generation without a compiler. Skips (not a failure)
// what needs FMPy when it is not importable (pip install fmpy; PYTHON selects the interpreter).
//
//   node tests/engine/fmiExamples.mjs [engine]

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { chooseFmuBinary } from '../../src/fmiBinary.mjs';
import { generateFmuPackage } from '../../src/fmiExport.mjs';
import {
    allFmiExamples, engineReference, enginePath, exampleFolder, examplesDirectory, execute, exportDocument, exportOptions, fmiVersions, parseReferenceCsv
} from '../../scripts/fmiExamples.mjs';
import { fmpyPlatforms } from './fixtures/fmuFidelityFixture.mjs';

const executable = process.argv[2] ?? enginePath();
const python = process.env.PYTHON || 'python3';
// Each FMU and the engine compute the same operations in the same order, so they agree to rounding; this is far tighter than the
// .opt's RelTol, which is for other tools' comparisons.
const tolerance = 1e-12;
// A Model Exchange FMU under FMPy's CVODE at 1e-10 against the engine's Tsit5 at 1e-10: both within their solvers' errors.
const modelExchangeTolerance = 1e-6;
const modelExchangeRelativeTolerance = 1e-10;

function largestDifference(rows, reference) {
    let largest = 0;
    rows.forEach((row, rowIndex) => row.forEach((value, column) => {
        const expected = reference[rowIndex][column];
        largest = Math.max(largest, Math.abs(value - expected) / Math.max(1, Math.abs(expected)));
    }));
    return largest;
}

// A Model Exchange simulation's rows at the reference's sample times: a host records extra rows at each event (before and after it),
// which fall between the samples; a row at a sample time is the last one there.
function rowsAtSampleTimes(rows, reference, label) {
    const step = reference[1][0] - reference[0][0];
    const byIndex = new Map();
    for (const row of rows) {
        const index = Math.round((row[0] - reference[0][0]) / step);
        if (Math.abs(row[0] - (reference[0][0] + index * step)) <= 1e-9 * Math.max(1, Math.abs(row[0]))) byIndex.set(index, row);
    }
    return reference.map((expected, index) => {
        const row = byIndex.get(index);
        assert.ok(row, `${label}: no row at t = ${expected[0]}.`);
        return row;
    });
}

const simulateScript = `
${fmpyPlatforms}
import json, sys, fmpy
from fmpy import simulate_fmu
from fmpy.validation import validate_fmu
path, start, stop, step, names, tolerance = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]), json.loads(sys.argv[5]), sys.argv[6]
problems = validate_fmu(path)
if tolerance == 'validate':
    result = None
elif tolerance == 'cosimulation':
    result = None if problems else simulate_fmu(path, start_time=start, stop_time=stop, output_interval=step, output=names)
else:
    result = None if problems else simulate_fmu(path, fmi_type='ModelExchange', solver='CVode', relative_tolerance=float(tolerance),
        start_time=start, stop_time=stop, output_interval=step, output=names)
print(json.dumps({'fmpy': fmpy.__version__, 'problems': problems,
    'rows': [] if result is None else [[float(row['time'])] + [float(row[name]) for name in names] for row in result]}))
`;

const directory = await mkdtemp(join(tmpdir(), 'konjugateFmiExamples-'));
try {
    const fmpy = (await execute(python, ['-c', 'import fmpy'])).code === 0;
    // FMPy's CVODE (fmpy.sundials) loads its libraries when imported: it fails where FMPy ships none for this computer (0.3.21 on Apple Silicon).
    const hasCvode = async (interpreter) => (await execute(interpreter, ['-c', 'import fmpy.sundials'])).code === 0;
    const cvodePython = process.env.KONJUGATE_FMPY_PYTHON && await hasCvode(process.env.KONJUGATE_FMPY_PYTHON) ? process.env.KONJUGATE_FMPY_PYTHON
        : fmpy && await hasCvode(python) ? python : null;
    const scriptPath = join(directory, 'simulate.py');
    await writeFile(scriptPath, simulateScript, 'utf8');

    async function simulate(fmuPath, example, names, how = 'cosimulation', interpreter = python) {
        const run = await execute(interpreter, [scriptPath, fmuPath, String(example.startTime), String(example.stopTime), String(example.stepSize), JSON.stringify(names), how]);
        assert.equal(run.code, 0, `FMPy could not simulate ${fmuPath}: ${run.stderr}`);
        return JSON.parse(run.stdout.trim().split('\n').at(-1));
    }

    for (const example of allFmiExamples) for (const fmiVersion of fmiVersions) {
        const exampleLabel = `${exampleFolder(example, fmiVersion)} (FMI ${fmiVersion}${example.modelExchange ? ' Model Exchange' : ''})`;
        const folder = join(examplesDirectory, exampleFolder(example, fmiVersion));
        const reference = parseReferenceCsv(await readFile(join(folder, `${example.name}_ref.csv`), 'utf8'));
        const names = reference.names.slice(1);

        // 1. The engine gives the committed reference result.
        const engine = await engineReference(example, directory, executable);
        assert.deepEqual(engine.names, names, `${exampleLabel}: the engine's outputs are not the reference result's columns.`);
        const engineDifference = largestDifference(engine.rows, reference.rows);
        assert.ok(engineDifference <= tolerance,
            `${exampleLabel}: the engine's run diverges from ${example.name}_ref.csv by ${engineDifference} (relative): regenerate the examples with node scripts/generateFmiExamples.mjs if the change is intended.`);
        console.log(`✓ ${exampleLabel}: the engine gives ${example.name}_ref.csv (largest difference ${engineDifference}).`);

        // 2. Today's exporter makes the same FMU.
        const committedPath = join(folder, `${example.name}.fmu`);
        const committed = unzipSync(new Uint8Array(await readFile(committedPath)));
        const fresh = await generateFmuPackage(await exportDocument(example), exportOptions(example, fmiVersion));
        const freshPath = join(directory, `${example.name}-${fmiVersion}.fmu`);
        await writeFile(freshPath, fresh);
        assert.equal(Buffer.from(unzipSync(new Uint8Array(fresh))['modelDescription.xml']).toString('utf8'), Buffer.from(committed['modelDescription.xml']).toString('utf8'),
            `${exampleLabel}: today's export has another modelDescription.xml than the committed FMU: regenerate the examples with node scripts/generateFmiExamples.mjs.`);
        console.log(`✓ ${exampleLabel}: today's export has the committed FMU's modelDescription.xml.`);

        // 3. FMPy validates and simulates them, giving the reference result.
        if (!fmpy) {
            console.log(`  (skipping ${exampleLabel} in FMPy: fmpy not importable -- pip install fmpy)`);
            continue;
        }
        const modelIdentifier = /modelIdentifier="([^"]*)"/.exec(Buffer.from(committed['modelDescription.xml']).toString('utf8'))[1];
        const choice = await chooseFmuBinary({ fmiVersion, modelIdentifier }, async (path) => committed[path] ?? null);
        const binary = choice.error ? null : choice;
        const candidates = [['the fresh export', freshPath], ...(binary ? [['the committed FMU', committedPath]] : [])];
        if (example.modelExchange) {
            for (const [label, path] of candidates) {
                const validation = await simulate(path, example, names, 'validate');
                assert.deepEqual(validation.problems, [], `${exampleLabel}: FMPy ${validation.fmpy} finds ${label} invalid.`);
                if (!cvodePython) {
                    console.log(`✓ ${exampleLabel}: FMPy ${validation.fmpy} validates ${label} (not simulated: no FMPy with CVODE here -- KONJUGATE_FMPY_PYTHON)`);
                    continue;
                }
                const simulation = await simulate(path, example, names, String(modelExchangeRelativeTolerance), cvodePython);
                assert.deepEqual(simulation.problems, [], `${exampleLabel}: FMPy ${simulation.fmpy} finds ${label} invalid.`);
                const difference = largestDifference(rowsAtSampleTimes(simulation.rows, reference.rows, `${exampleLabel}, ${label}`), reference.rows);
                assert.ok(difference <= modelExchangeTolerance,
                    `${exampleLabel}: FMPy's CVODE simulation of ${label} diverges from ${example.name}_ref.csv by ${difference} (relative).`);
                console.log(`✓ ${exampleLabel}: FMPy ${validation.fmpy} validates ${label}; FMPy ${simulation.fmpy} integrates it with CVODE at ${modelExchangeRelativeTolerance}, within ${difference.toExponential(2)} of ${example.name}_ref.csv (bound ${modelExchangeTolerance}).`);
            }
            if (!binary) console.log(`  (skipping the committed ${exampleLabel} in FMPy: it has no binary for ${process.platform} ${process.arch})`);
            continue;
        }
        for (const [label, path] of candidates) {
            const simulation = await simulate(path, example, names);
            assert.deepEqual(simulation.problems, [], `${exampleLabel}: FMPy ${simulation.fmpy} finds ${label} invalid.`);
            assert.equal(simulation.rows.length, reference.rows.length, `${exampleLabel}: FMPy gave ${simulation.rows.length} rows for ${label}, not ${reference.rows.length}.`);
            const difference = largestDifference(simulation.rows, reference.rows);
            assert.ok(difference <= tolerance, `${exampleLabel}: FMPy's simulation of ${label} diverges from ${example.name}_ref.csv by ${difference} (relative).`);
            console.log(`✓ ${exampleLabel}: FMPy ${simulation.fmpy} validates ${label} and its simulation gives ${example.name}_ref.csv (largest difference ${difference}).`);
        }
        if (!binary) console.log(`  (skipping the committed ${exampleLabel} in FMPy: it has no binary for ${process.platform} ${process.arch})`);
    }
} finally {
    await rm(directory, { recursive: true, force: true });
}
