/* Copyright © 2026 Zenin Easa Panthakkalakath */

// A prototype of node-by-node stepping, written for the extrapolated-coupling study (extrapolatedCoupling.mjs) and nothing else: the
// engine does not use it, and no model or result depends on it.
//
// It steps a model the way the engine's default does (docs/parallelExecution.md, engine/src/executionPlan.cpp): every node integrates
// its own Rate states over the global step H in n equal substeps of explicit or semi-implicit Euler, and reads what other nodes give it
// (their states, or values set at the step's end, such as an Update) from the snapshot taken at the start of the step. The study checks
// that, held, it gives the engine's numbers. It can then read those values another way, which the engine cannot:
//
//   held          s(t_n + τ) = s(t_n), the snapshot, as the engine does
//   extrapolated  s(t_n + τ) = s(t_n) + (τ / H) (s(t_n) - s(t_{n-1})), linear through the last two snapshots (held on the first step)
//
// as docs/proposals/integrators.md (What each does to coupling accuracy) proposes. A node reads at the start of each substep (Verlet's
// speeds at its middle), so with one substep of explicit Euler τ is always 0 and the two schemes are the same.
//
// A model here is { nodes, signals }:
//   nodes[i]   { initial: [...], substeps, integration: 'explicit' | 'semiImplicit' | 'verlet', reads: [signal indexes], rate(x, inputs, i?) }
//              rate(x, inputs) returns the derivative of every state; under semiImplicit and verlet, rate(x, inputs, k) is asked for state k
//              alone, with the states before k already updated in this substep (semiImplicit), or with the first half of the states the
//              positions and the second their speeds (verlet, whose speeds read other nodes at the middle of each substep).
//   signals[j] { node, value(x, signalsAtEnd) }: a value other nodes read, worked out at each step's end from its node's new states and,
//              for a value that depends on one set earlier at the same end, the signals before it.

export function createCoSimulation(model, { coupling = 'held' } = {}) {
    const nodes = model.nodes.map((node) => ({ ...node, x: Float64Array.from(node.initial) }));
    let signals = Float64Array.from(model.signalsInitial ?? model.signals.map((signal) => signal.value(nodes[signal.node].x, [])));
    let previous = null;
    function step(H) {
        for (const node of nodes) {
            const h = H / node.substeps;
            const inputs = new Float64Array(node.reads.length);
            for (let k = 0; k < node.substeps; ++k) {
                const fraction = (k * h) / H;
                node.reads.forEach((signal, index) => {
                    inputs[index] = coupling === 'extrapolated' && previous ? signals[signal] + fraction * (signals[signal] - previous[signal]) : signals[signal];
                });
                if (node.integration === 'verlet') {
                    // Störmer–Verlet as the engine takes it: the first half of the states (positions) a half step with rates read at
                    // the substep's start, the second (speeds) a whole step with rates read at its middle, the first the other half.
                    const half = node.x.length / 2;
                    const middle = new Float64Array(node.reads.length);
                    node.reads.forEach((signal, index) => {
                        middle[index] = coupling === 'extrapolated' && previous ? signals[signal] + (fraction + h / (2 * H)) * (signals[signal] - previous[signal]) : signals[signal];
                    });
                    for (let state = 0; state < half; ++state) node.x[state] += (h / 2) * node.rate(node.x, inputs, state);
                    const speeds = Array.from({ length: node.x.length - half }, (_unused, index) => node.rate(node.x, middle, half + index));
                    speeds.forEach((rate, index) => { node.x[half + index] += h * rate; });
                    for (let state = 0; state < half; ++state) node.x[state] += (h / 2) * node.rate(node.x, middle, state);
                } else if (node.integration === 'semiImplicit') {
                    for (let state = 0; state < node.x.length; ++state) node.x[state] += h * node.rate(node.x, inputs, state);
                } else {
                    const derivative = node.rate(node.x, inputs);
                    for (let state = 0; state < node.x.length; ++state) node.x[state] += h * derivative[state];
                }
            }
        }
        const next = new Float64Array(signals.length);
        model.signals.forEach((signal, index) => { next[index] = signal.value(nodes[signal.node].x, next, signals); });
        previous = signals;
        signals = next;
    }
    return {
        step,
        states: () => nodes.flatMap((node) => Array.from(node.x)),
        signals: () => Array.from(signals),
        // Everything a step reads: the states, the snapshot and the one before it. A step is linear in these for a linear model.
        vector: () => [...nodes.flatMap((node) => Array.from(node.x)), ...signals, ...(previous ?? signals)],
        setVector(vector) {
            let offset = 0;
            for (const node of nodes) { for (let state = 0; state < node.x.length; ++state) node.x[state] = vector[offset++]; }
            signals = Float64Array.from(vector.slice(offset, offset + signals.length));
            previous = Float64Array.from(vector.slice(offset + signals.length));
        }
    };
}

// Samples of every state after each output interval (a whole number of steps), the initial state first.
export function runCoSimulation(model, { H, targetTime, outputInterval, coupling }) {
    const simulation = createCoSimulation(model, { coupling });
    const stepsPerSample = Math.round(outputInterval / H);
    const samples = [simulation.states().concat(simulation.signals())];
    const steps = Math.round(targetTime / H);
    for (let index = 1; index <= steps; ++index) {
        simulation.step(H);
        if (index % stepsPerSample === 0) samples.push(simulation.states().concat(simulation.signals()));
    }
    return samples;
}

// The classical Runge–Kutta 4 on one vector, as the engine applies it to the whole model.
export function rungeKutta4(rate, initial, { H, targetTime, outputInterval }) {
    let y = Float64Array.from(initial);
    const samples = [Array.from(y)];
    const stepsPerSample = Math.round(outputInterval / H);
    const axpy = (base, k, scale) => base.map((value, index) => value + scale * k[index]);
    for (let index = 1; index <= Math.round(targetTime / H); ++index) {
        const k1 = rate(y);
        const k2 = rate(axpy(y, k1, H / 2));
        const k3 = rate(axpy(y, k2, H / 2));
        const k4 = rate(axpy(y, k3, H));
        y = y.map((value, state) => value + (H / 6) * (k1[state] + 2 * k2[state] + 2 * k3[state] + k4[state]));
        if (index % stepsPerSample === 0) samples.push(Array.from(y));
    }
    return samples;
}

// The largest growth of any mode of a linear map, by repeated squaring (normalised so it neither overflows nor underflows):
// ||M^(2^m)||^(1/2^m) tends to the spectral radius. Above 1, some mode grows without end.
export function spectralRadius(matrix, squarings = 40) {
    let current = matrix.map((row) => Float64Array.from(row));
    let logScale = 0;
    let power = 1;
    const size = matrix.length;
    let estimate = 0;
    for (let iteration = 0; iteration < squarings; ++iteration) {
        const next = Array.from({ length: size }, () => new Float64Array(size));
        for (let i = 0; i < size; ++i) for (let k = 0; k < size; ++k) { const a = current[i][k]; if (a !== 0) for (let j = 0; j < size; ++j) next[i][j] += a * current[k][j]; }
        power *= 2;
        logScale *= 2;
        let norm = 0;
        for (const row of next) for (const value of row) norm = Math.max(norm, Math.abs(value));
        if (norm === 0) return 0;
        for (const row of next) for (let j = 0; j < size; ++j) row[j] /= norm;
        logScale += Math.log(norm);
        current = next;
        estimate = Math.exp(logScale / power);
    }
    return estimate;
}

// The map one global step applies, for a linear model with its forcing set to zero: column c is a step from the c-th unit vector.
// exclude: indexes of states nothing reads (a position only integrated from a speed), whose eigenvalue of 1 says nothing of stability.
export function stepMatrix(model, H, coupling, { exclude = [] } = {}) {
    const simulation = createCoSimulation(model, { coupling });
    const size = simulation.vector().length;
    const kept = Array.from({ length: size }, (_unused, index) => index).filter((index) => !exclude.includes(index));
    const matrix = kept.map(() => new Array(kept.length).fill(0));
    kept.forEach((column, columnIndex) => {
        const unit = new Array(size).fill(0);
        unit[column] = 1;
        simulation.setVector(unit);
        simulation.step(H);
        const after = simulation.vector();
        kept.forEach((row, rowIndex) => { matrix[rowIndex][columnIndex] = after[row]; });
    });
    return matrix;
}

// Runge–Kutta 4's map for y' = A y over a step H: I + Z + Z^2/2 + Z^3/6 + Z^4/24 with Z = H A.
export function rungeKutta4Matrix(systemMatrix, H) {
    const size = systemMatrix.length;
    const result = Array.from({ length: size }, (_unused, row) => Array.from({ length: size }, (_also, column) => (row === column ? 1 : 0)));
    let term = result.map((row) => [...row]);
    for (let order = 1; order <= 4; ++order) {
        term = term.map((row) => Array.from({ length: size }, (_unused, column) => row.reduce((sum, value, k) => sum + value * systemMatrix[k][column], 0) * H / order));
        term.forEach((row, rowIndex) => row.forEach((value, column) => { result[rowIndex][column] += value; }));
    }
    return result;
}

// The first global step at which a run starts to grow, scanning a logarithmic grid of steps from low to high and then bisecting between
// the last stable step and the first unstable one, to a relative width. The stable steps need not be one interval (a held coupling is
// stable again at steps so long that each is a relaxation sweep), so the scan also says where above the first instability it is stable
// again, if anywhere on the grid.
export function firstInstability(isStable, { low, high, points = 160, relativeWidth = 1e-3 }) {
    const grid = Array.from({ length: points }, (_unused, index) => low * (high / low) ** (index / (points - 1)));
    const firstUnstable = grid.findIndex((step) => !isStable(step));
    if (firstUnstable === -1) return { stableBelow: Infinity, stableAgain: null };
    if (firstUnstable === 0) return { stableBelow: 0, stableAgain: null };
    let stable = grid[firstUnstable - 1];
    let unstable = grid[firstUnstable];
    while ((unstable - stable) / stable > relativeWidth) {
        const middle = Math.sqrt(stable * unstable);
        if (isStable(middle)) stable = middle; else unstable = middle;
    }
    const again = grid.slice(firstUnstable).find((step) => isStable(step));
    return { stableBelow: stable, stableAgain: again ?? null };
}
