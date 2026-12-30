/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Writes the OpenModelica reference data of the index reduction benchmarks (docs/proposals/algebraicConstraints.md, Verification, Higher
// index): each model written out again in Modelica, from its problem's description, with its constraint as the equation it is (the rod's
// length, continuity), so that OpenModelica's own index reduction (Pantelides with dummy derivatives or dynamic state selection) is what
// is compared, not Konjugate's. Each is translated, compiled and simulated by native OpenModelica with IDA at a tight tolerance; the
// samples are written to the problem's openModelica.json beside its reference.json. Commit the data, not the tool.
//
//   mechanical/pendulum   the Cartesian pendulum (x, y, vx, vy, the rod's force T; x² + y² = L²), 16 s at 2^-4 s, IDA at 1e-12
//   fluid/pumpSuction     the incompressible pump suction line (three inertial pipes, continuity at both junctions and at the pump),
//                         20 s at 0.02 s, IDA at 1e-10
//
//   KONJUGATE_OPENMODELICA_HOME=<OpenModelica's prefix> node benchmarks/reference/openModelicaReferences.mjs [problem ...]

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const benchmarks = join(import.meta.dirname, '..');
const home = process.env.KONJUGATE_OPENMODELICA_HOME;
if (!home) throw new Error('Set KONJUGATE_OPENMODELICA_HOME to OpenModelica\'s prefix (the folder holding bin/omc).');
const omc = join(home, 'bin', 'omc');

const real = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));

function execute(command, args, cwd) {
    return new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        child.stdout.on('data', (chunk) => { output += chunk; });
        child.stderr.on('data', (chunk) => { output += chunk; });
        child.once('error', reject);
        child.once('exit', (code) => resolve({ code, output }));
    });
}

// Simulates `source` (a model named `name`) and returns the named columns at each sample, the first row at a time (OpenModelica writes a
// second row at an event: the value just before it is kept, as Konjugate's sample at a corner is).
async function simulate(name, source, { stopTime, intervals, tolerance, columns }) {
    const directory = await mkdtemp(join(tmpdir(), 'konjugateOpenModelica-'));
    try {
        await writeFile(join(directory, `${name}.mo`), source);
        const script = `loadFile("${name}.mo"); getErrorString();\nsimulate(${name}, stopTime = ${real(stopTime)}, numberOfIntervals = ${intervals}, tolerance = ${tolerance}, method = "ida", outputFormat = "csv"); getErrorString();\n`;
        await writeFile(join(directory, 'run.mos'), script);
        const { code, output } = await execute(omc, ['run.mos'], directory);
        if (code !== 0 || !/The simulation finished successfully/.test(output)) throw new Error(`${name}: OpenModelica did not simulate it:\n${output}`);
        const [header, ...lines] = (await readFile(join(directory, `${name}_res.csv`), 'utf8')).trim().split('\n');
        const names = header.split(',').map((entry) => entry.replace(/"/g, ''));
        const at = columns.map((column) => {
            const index = names.indexOf(column);
            if (index < 0) throw new Error(`${name}: no column ${column} in ${names.join(', ')}`);
            return index;
        });
        const times = [];
        const states = [];
        const interval = stopTime / intervals;
        for (const line of lines) {
            const values = line.split(',').map(Number);
            const sample = Math.round(values[0] / interval);
            if (Math.abs(values[0] - sample * interval) > 1e-9 || times.length > sample) continue;
            times.push(sample * interval);
            states.push(at.map((index) => values[index]));
        }
        if (times.length !== intervals + 1) throw new Error(`${name}: ${times.length} samples, expected ${intervals + 1}.`);
        const version = (await execute(omc, ['--version'], directory)).output.trim();
        return { times, states, version };
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const problems = {
    async 'mechanical/pendulum'() {
        const g = 9.81, length = 1, mass = 1, angle = 2;
        const source = `model CartesianPendulum
  parameter Real L = ${real(length)}, g = ${real(g)}, m = ${real(mass)};
  Real x(start = sin(${real(angle)}), fixed = true);
  Real y(start = -cos(${real(angle)}));
  Real vx(start = 0.0, fixed = true);
  Real vy(start = 0.0);
  Real T;
equation
  der(x) = vx;
  der(y) = vy;
  m*der(vx) = -T*x/L;
  m*der(vy) = -m*g - T*y/L;
  x^2 + y^2 = L^2;
end CartesianPendulum;
`;
        const columns = ['x', 'y', 'vx', 'vy', 'T'];
        const run = await simulate('CartesianPendulum', source, { stopTime: 16, intervals: 256, tolerance: 1e-12, columns });
        return {
            description: 'The pendulum of examples/cartesianPendulum.kjt in Cartesian coordinates (1 kg, 1 m, released from rest at 2 rad), simulated by OpenModelica with its own index reduction: x, y (m), vx, vy (m/s) and the rod\'s force T (N).',
            source, method: 'ida', tolerance: 1e-12, columns, ...run
        };
    },
    async 'fluid/pumpSuction'() {
        const friction = (k, a, eps, q) => `${real(k)}*8*((8/(${real(a)}*abs(${q})+0.000001))^12+((2.457*log(1/((7/(${real(a)}*abs(${q})+0.000001))^0.9+${real(eps)})))^16+(37530/(${real(a)}*abs(${q})+0.000001))^16)^(-1.5))^(1/12)*${q}^2`;
        const p0 = 99973.98075094123;
        const vapour = 23304.27965090906, k = 0.00006795786612300373;
        const source = `model PumpSuctionIncompressible
  parameter Real I1 = 138689.54412240844, I2 = 9763743.906217555, I3 = 10569028.346925791;
  parameter Real C = 0.0001, S1 = 3678.75;
  constant Real pi = 3.141592653589793;
  parameter Real Qm = 0.00003753866734722222, f = 1.65, tr = 1.0;
  Real q1(start = 0.0), q2(start = 0.0), q3(start = 0.0);
  Real pm, pb, pp, qd;
  Real pt(start = ${real(p0)}, fixed = true);
  Real npsh(start = ${real((p0 - vapour) * k)}, fixed = true);
  Real pavg(start = ${real(p0)}, fixed = true);
  Real design(start = ${real((p0 - vapour) * k - 1)}, fixed = true);
equation
  qd = Qm*pi*min(1.0, time/tr)*max(0.0, sin(2*pi*f*time));
  I1*der(q1) = pt + S1 - ${friction(8304776811.3082285, 2426142.4251813316, 0.0002613567073170732, 'q1')} - pm;
  I2*der(q2) = pm - ${friction(106799996672.38704, 2426142.4251813316, 0.0002613567073170732, 'q2')} - pb;
  I3*der(q3) = pb - ${friction(8271106581094.391, 9199707.693173142, 0.0009910404624277457, 'q3')} - pp;
  q1 = q2;
  q2 = q3;
  q3 = qd;
  der(pt) = -q1/C;
  der(npsh) = ((pp - ${real(vapour)})*${real(k)} - npsh)/0.05;
  der(pavg) = pp - pavg;
  der(design) = (npsh - 1 - design)/0.05;
end PumpSuctionIncompressible;
`;
        const columns = ['q1', 'q2', 'q3', 'pm', 'pb', 'pp', 'pt', 'npsh', 'pavg', 'design'];
        const run = await simulate('PumpSuctionIncompressible', source, { stopTime: 20, intervals: 1000, tolerance: 1e-10, columns });
        return {
            description: 'The incompressible pump suction line of examples/pumpSuctionIncompressible.kjt, simulated by OpenModelica with its own index reduction: the three flows (m^3/s), the manifold, branch and pump pressures (Pa), the tank\'s pressure (Pa), npshHead (m), pressureAveraged (Pa), npshDesign (m).',
            source, method: 'ida', tolerance: 1e-10, columns, ...run
        };
    }
};

for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(problems)) {
    const content = await problems[name]();
    const { version, ...rest } = content;
    await writeFile(join(benchmarks, name, 'openModelica.json'), `${JSON.stringify({ ...rest, provenance: { generator: 'benchmarks/reference/openModelicaReferences.mjs', openModelica: version } }, null, 1)}\n`);
    console.log(`Wrote benchmarks/${name}/openModelica.json.`);
}
