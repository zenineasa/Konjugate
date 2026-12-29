/* Copyright © 2026 Zenin Easa Panthakkalakath */

// OpenModelica on the comparison problems (problems.mjs), as compare.mjs drives it, a round at a time beside the other tools.
//
// OpenModelica runs natively, the command-line build npm run benchmark:setup installs and checks (pinned in ../tools.mjs: until 1.28.0
// is released a 1.28 beta, which the reports name as one). Each problem is written as a Modelica model whose states carry the problem's
// absolute-tolerance scale as their `nominal`, since OpenModelica's solvers take each state's absolute tolerance as the tolerance times
// its nominal value, and is translated and compiled once (with a symbolic Jacobian), its frontend, backend, code generation and C
// compilation timed by OpenModelica itself. The executable is then run for each method (../tools.mjs, openModelicaMethods) and
// tolerance: its solve time is its total from OpenModelica's own timers less the parts that are not solving (solveSeconds below), its
// wall time the executable's whole run. Output
// is at the problem's samples (numberOfIntervals); at an event OpenModelica writes extra rows, and the row at each sample time is used.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { errorMetrics } from '../../lib/metrics.mjs';
import { omcExecutable, openModelica, openModelicaMethods } from '../tools.mjs';
import { modelicaLadder } from '../../electrical/algebraicCircuits/ladder.mjs';

function execute(command, args, { cwd } = {}) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        let diagnostics = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { diagnostics += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, output, diagnostics }));
    });
}

const real = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));

// The problem as a Modelica model, the states in the tools' order, named as stateNames() says.
function modelica(problem, name) {
    const p = problem.parameters;
    const nominal = problem.absoluteScale;
    const start = problem.initial;
    const scalar = (names) => names.map((stateName, index) => `  Real ${stateName}(start = ${real(start[index])}, fixed = true, nominal = ${real(nominal[index])});`).join('\n');
    if (problem.kind === 'robertson') {
        return `model ${name}\n  parameter Real k1 = ${real(p.k1)}, k2 = ${real(p.k2)}, k3 = ${real(p.k3)};\n${scalar(['a', 'b', 'c'])}\nequation\n  der(a) = -k1*a + k3*b*c;\n  der(b) = k1*a - k3*b*c - k2*b^2;\n  der(c) = k2*b^2;\nend ${name};\n`;
    }
    if (problem.kind === 'vanDerPol') return `model ${name}\n  parameter Real mu = ${real(p.mu)};\n${scalar(['x', 'y'])}\nequation\n  der(x) = y;\n  der(y) = mu*(1 - x^2)*y - x;\nend ${name};\n`;
    if (problem.kind === 'lorenz') {
        return `model ${name}\n  parameter Real sigma = ${real(p.sigma)}, rho = ${real(p.rho)}, beta = ${real(p.beta)};\n${scalar(['x', 'y', 'z'])}\nequation\n  der(x) = sigma*(y - x);\n  der(y) = x*(rho - z) - y;\n  der(z) = x*y - beta*z;\nend ${name};\n`;
    }
    if (problem.kind === 'linear') {
        const n = p.rows.length;
        const array = (values) => `{${values.map(real).join(', ')}}`;
        const equations = p.rows.map((row, index) => `  der(x[${index + 1}]) = ${row.map(([column, value]) => `(${real(value)})*x[${column + 1}]`).join(' + ')}${p.forcing[index] ? ` + (${real(p.forcing[index])})` : ''};`).join('\n');
        return `model ${name}\n  Real x[${n}](start = ${array(start)}, each fixed = true, nominal = ${array(nominal)});\nequation\n${equations}\nend ${name};\n`;
    }
    if (problem.kind === 'buck') {
        return `model ${name}\n  parameter Real Vin = ${real(p.inputVoltage)}, L = ${real(p.inductance)}, C = ${real(p.capacitance)}, R = ${real(p.load)}, r = ${real(p.windingResistance + p.switchResistance)};\n`
            + `  parameter Real omega = ${real(2 * Math.PI * p.frequency)}, phase = ${real(Math.PI * p.duty)};\n${scalar(['i', 'v', 'Ein', 'Eloss', 'Eload'])}\n  Real s;\nequation\n`
            + `  s = if cos(omega*time - phase) >= cos(phase) then 1 else 0;\n  der(i) = (s*Vin - r*i - v)/L;\n  der(v) = (i - v/R)/C;\n  der(Ein) = s*Vin*i;\n  der(Eloss) = r*i^2;\n  der(Eload) = v^2/R;\nend ${name};\n`;
    }
    // The algebraic problems: the constraints as equations OpenModelica tears and solves inside each evaluation.
    if (problem.kind === 'diodeClamp') {
        return `model ${name}\n  parameter Real A = ${real(p.amplitude)}, f = ${real(p.frequency)}, Rs = ${real(p.sourceResistance)}, Is = ${real(p.saturationCurrent)}, VT = ${real(p.thermalVoltage)}, R = ${real(p.resistance)}, C = ${real(p.capacitance)};\n  constant Real pi = ${Math.PI};\n`
            + `  Real q(start = 0.0, fixed = true, nominal = ${real(nominal[0])});\n  Real V(start = 0.0);\nequation\n  der(q) = (V - q/C)/R;\n`
            + `  0 = (A*sin(2*pi*f*time) - V)/Rs - Is*(exp(V/VT) - 1) - (V - q/C)/R;\nend ${name};\n`;
    }
    if (problem.kind === 'fourBar') {
        return `model ${name}\n  parameter Real g = ${real(p.ground)}, cr = ${real(p.crank)}, co = ${real(p.coupler)}, ro = ${real(p.rocker)}, w = ${real(p.omega)};\n`
            + `  Real a(start = 0.0, fixed = true);\n  Real b(start = ${real(start[1])});\n  Real c(start = ${real(start[2])});\nequation\n  der(a) = w;\n`
            + `  0 = cr*cos(a) + co*cos(b) - ro*cos(c) - g;\n  0 = cr*sin(a) + co*sin(b) - ro*sin(c);\nend ${name};\n`;
    }
    if (problem.kind === 'cauer') {
        // Flat equations (no Modelica Standard Library here): each node's voltage integrates its rate, which Kirchhoff's current law fixes.
        return `model ${name}\n  parameter Real l1 = ${real(p.l1)}, l2 = ${real(p.l2)}, c1 = ${real(p.c1)}, c2 = ${real(p.c2)}, c3 = ${real(p.c3)}, c4 = ${real(p.c4)}, c5 = ${real(p.c5)};\n`
            + `  parameter Real r1 = ${real(p.r1)}, r2 = ${real(p.r2)}, stepAt = ${real(p.stepAt)}, stepVoltage = ${real(p.stepVoltage)};\n${scalar(['v1', 'v2', 'v3', 'i1', 'i2'])}\n  Real a1, a2, a3;\n  Real u;\nequation\n`
            + `  u = if time < stepAt then 0.0 else stepVoltage;\n  der(v1) = a1;\n  der(v2) = a2;\n  der(v3) = a3;\n  der(i1) = (v1 - v2)/l1;\n  der(i2) = (v2 - v3)/l2;\n`
            + `  0 = (u - v1)/r1 - i1 - c1*a1 - c2*(a1 - a2);\n  0 = i1 - i2 + c2*(a1 - a2) - c3*a2 - c4*(a2 - a3);\n  0 = i2 + c4*(a2 - a3) - c5*a3 - v3/r2;\nend ${name};\n`;
    }
    if (problem.kind === 'diodeLadder') return modelicaLadder(p.size, name, { nominalCharge: nominal[0] });
    throw new Error(`unknown kind ${problem.kind}`);
}

function stateNames(problem) {
    if (problem.kind === 'robertson') return ['a', 'b', 'c'];
    if (problem.kind === 'vanDerPol') return ['x', 'y'];
    if (problem.kind === 'lorenz') return ['x', 'y', 'z'];
    if (problem.kind === 'buck') return ['i', 'v', 'Ein', 'Eloss', 'Eload'];
    if (problem.kind === 'diodeClamp') return ['q', 'V'];
    if (problem.kind === 'fourBar') return ['a', 'b', 'c'];
    if (problem.kind === 'cauer') return ['v1', 'v2', 'v3', 'i1', 'i2', 'a1', 'a2', 'a3'];
    if (problem.kind === 'diodeLadder') return [...Array.from({ length: problem.parameters.size }, (_unused, index) => `q[${index + 1}]`), ...Array.from({ length: problem.parameters.size }, (_unused, index) => `V[${index + 1}]`)];
    return problem.parameters.rows.map((_row, index) => `x[${index + 1}]`);
}

function parseCsv(text) {
    const [header, ...lines] = text.trim().split('\n');
    return { columns: header.split(',').map((column) => column.replace(/^"|"$/g, '')), rows: lines.map((line) => line.split(',').map(Number)) };
}

// The row at each sample: the last row written at that time (after an event's, if one falls on it).
function atSamples({ columns, rows }, times, names, compared) {
    const timeColumn = columns.indexOf('time');
    const indexes = compared.map((index) => columns.indexOf(names[index]));
    if (indexes.some((index) => index < 0)) throw new Error(`OpenModelica's result lacks ${compared.map((index) => names[index]).filter((_name, k) => indexes[k] < 0).join(', ')}`);
    let cursor = 0;
    return times.map((time) => {
        const tolerance = 1e-9 * Math.max(Math.abs(time), times.at(-1) * 1e-6);
        while (cursor < rows.length && rows[cursor][timeColumn] < time - tolerance) cursor += 1;
        let found = cursor;
        while (found + 1 < rows.length && Math.abs(rows[found + 1][timeColumn] - time) <= tolerance) found += 1;
        if (found >= rows.length || Math.abs(rows[found][timeColumn] - time) > tolerance) throw new Error(`no output row at t = ${time}`);
        return indexes.map((index) => rows[found][index]);
    });
}

// The integration, from OpenModelica's own timers (LOG_STATS): its total less pre-initialization, initialization and writing the result
// file, the parts of it that are not solving. Reading its XML files is printed without a percentage and is not in the total. What remains
// is the solver's own work ("solver (excl. callbacks)"), the model's equations and Jacobian it called ("simulation", which OpenModelica
// gives as what is left of the total), steps, events and its overhead. "simulation" alone is not the solve: it leaves out the solver's
// work, and as a remainder it can even be negative on a cold first run.
const notSolving = ['pre-initialization', 'initialization', 'creating output-file'];
export function solveSeconds(log) {
    const timer = (name) => Number(new RegExp(`(-?[0-9.]+(?:e[-+]?[0-9]+)?)s\\s+(?:\\[\\s*-?[0-9.]+%\\]\\s+)?${RegExp.escape(name)}\\s*$`, 'm').exec(log)?.[1]);
    const total = timer('total');
    const excluded = notSolving.map(timer);
    if (!Number.isFinite(total) || excluded.some((value) => !Number.isFinite(value))) throw new Error('OpenModelica printed no timers (LOG_STATS) to take its solve time from');
    return total - excluded.reduce((sum, value) => sum + value, 0);
}

function statistics(log) {
    const number = (pattern) => Number(pattern.exec(log)?.[1] ?? NaN);
    const value = (pattern) => (Number.isFinite(number(pattern)) ? number(pattern) : null);
    return { steps: value(/(\d+)\s+steps taken/), nfev: value(/(\d+)\s+calls of functionODE/), njev: value(/(\d+)\s+evaluations of jacobian/), rejected: value(/(\d+)\s+error test failures/), events: value(/(\d+)\s+state events/) };
}

// work: a directory for the models and their results. Returns the session: start(), build(problem), run(problem, method, relative,
// referenceSamples) and stop().
export function createOpenModelica(work) {
    const built = new Map();
    const session = {
        version: '',
        beta: openModelica.beta,
        async start() {
            if (!existsSync(omcExecutable)) throw new Error(`OpenModelica is not installed (${omcExecutable}): run npm run benchmark:setup.`);
            const installed = (await execute(omcExecutable, ['--version'])).output.trim();
            if (installed !== openModelica.omcVersion) throw new Error(`OpenModelica ${installed || '(it did not run)'} is not the pinned ${openModelica.omcVersion}: run npm run benchmark:setup.`);
            session.version = `${installed}${openModelica.beta ? ', a beta' : ''} (build ${openModelica.version}), native; models translated with a symbolic Jacobian, executables run with -jacobian=coloredSymbolical`;
        },
        async stop() {},
        // Translates and compiles the problem's model; returns OpenModelica's own times for each phase, in seconds.
        async build(problem) {
            const name = `Konjugate_${problem.id}`;
            const directory = join(work, problem.id);
            await mkdir(directory, { recursive: true });
            await writeFile(join(directory, `${name}.mo`), modelica(problem, name));
            const intervals = Math.round(problem.run.targetTime / problem.run.outputInterval);
            await writeFile(join(directory, 'build.mos'), [
                'setCommandLineOptions("--generateDynamicJacobian=symbolic"); getErrorString();',
                `loadFile("${name}.mo"); getErrorString();`,
                `res := simulate(${name}, startTime = 0.0, stopTime = ${real(problem.run.targetTime)}, numberOfIntervals = ${intervals}, tolerance = 1e-6, method = "ida", outputFormat = "csv", simflags = "-jacobian=coloredSymbolical");`,
                'getErrorString();'
            ].join('\n'));
            const result = await execute(omcExecutable, ['build.mos'], { cwd: directory });
            // OpenModelica prints simulate()'s record: its own time for each phase.
            const time = (field) => Number(new RegExp(`${field} = ([0-9.eE+-]+)`).exec(result.output)?.[1]);
            if (!existsSync(join(directory, name)) || !Number.isFinite(time('timeCompile'))) throw new Error(`translation failed: ${(result.output + result.diagnostics).slice(-300)}`);
            const [frontend, backend, simCode, templates, compile] = ['timeFrontend', 'timeBackend', 'timeSimCode', 'timeTemplates', 'timeCompile'].map(time);
            built.set(problem.id, { name, intervals, directory });
            return { frontend, backend, simCode, templates, compile, translation: frontend + backend + simCode + templates };
        },
        // One run of the built executable with a method: its wall time (the executable's whole run), and when referenceSamples are given,
        // the error and the work OpenModelica reports.
        async run(problem, method, relative, referenceSamples = null) {
            const { name, directory } = built.get(problem.id);
            const flags = openModelicaMethods[method];
            if (!flags) throw new Error(`OpenModelica has no method ${method} here (tools.mjs, openModelicaMethods).`);
            const started = process.hrtime.bigint();
            const ran = await execute(join(directory, name), [...flags, '-jacobian=coloredSymbolical', `-tolerance=${relative}`, '-r=result.csv', '-lv=LOG_STATS'], { cwd: directory });
            const nanoseconds = Number(process.hrtime.bigint() - started);
            const log = `${ran.output}${ran.diagnostics}`;
            if (ran.code !== 0) throw new Error(log.split('\n').filter((line) => /error|fail/i.test(line)).slice(0, 3).join(' ').slice(0, 300) || `exit ${ran.code}`);
            const timing = { seconds: solveSeconds(log), wallSeconds: nanoseconds / 1e9 };
            if (!referenceSamples) return timing;
            const samples = atSamples(parseCsv(await readFile(join(directory, 'result.csv'), 'utf8')), problem.times, stateNames(problem), problem.compared);
            return { ...timing, relativeError: errorMetrics(samples, referenceSamples).relativeError, work: statistics(log) };
        }
    };
    return session;
}
