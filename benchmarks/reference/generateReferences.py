# Copyright © 2026 Zenin Easa Panthakkalakath

"""Writes the benchmarks' numerical reference data (each problem's reference.json) with NumPy and SciPy.

These are independent implementations: the constants and equations are written out again here, from the problem descriptions, rather
than read from the JavaScript, so a mistake in either shows up as a disagreement the benchmark run reports.

  thermal/rcNetwork        scipy.linalg.expm of the augmented linear system (exact, to rounding)
  electrical/rlcCircuits   scipy.linalg.expm, and the energy dissipated from the energy balance (exact, to rounding)
  mechanical/pendulum      scipy.special.ellipj (exact, to rounding), and solve_ivp DOP853 at rtol = atol = 1e-12 (numerical)
  population/lotkaVolterra solve_ivp DOP853 at rtol = atol = 1e-12 (numerical: there is no closed form)
  fluid/pumpSuction        the incompressible pump suction line (examples/pumpSuctionIncompressible.kjt) in its index-1 form: the flows
                           equal the demand, the pressures from the momentum equations, the tank and the NPSH readouts by solve_ivp
                           Radau at rtol = 1e-12 between the demand's corners

Run one problem's only by naming it: python3 benchmarks/reference/generateReferences.py fluid/pumpSuction

A numerical reference is a high-accuracy solution by another method, not absolute truth; its own error is recorded with it where it can
be measured (the drift of a conserved quantity).

Reproduce, from the repository root, in a virtual environment outside the repository:

  python3 -m venv /tmp/konjugate-benchmarks-venv
  /tmp/konjugate-benchmarks-venv/bin/pip install numpy scipy
  /tmp/konjugate-benchmarks-venv/bin/python benchmarks/reference/generateReferences.py
"""

import json
import math
import platform
from pathlib import Path

import numpy as np
import scipy
from scipy.integrate import solve_ivp
from scipy.linalg import expm
from scipy.special import ellipj, ellipk

BENCHMARKS = Path(__file__).resolve().parent.parent
RTOL = 1e-12
ATOL = 1e-12


def times(target, interval):
    count = round(target / interval)
    return [index * interval for index in range(count + 1)]


def affine(matrix, forcing, initial, sample_times, offset=None):
    """x' = A x + b, solved for z = x - offset (forcing b + A offset) so an offset near the solution keeps the exponential well scaled."""
    size = len(initial)
    offset = np.zeros(size) if offset is None else np.asarray(offset, dtype=float)
    augmented = np.zeros((size + 1, size + 1))
    augmented[:size, :size] = matrix
    augmented[:size, size] = np.asarray(forcing, dtype=float) + np.asarray(matrix) @ offset
    start = np.append(np.asarray(initial, dtype=float) - offset, 1.0)
    return [(expm(augmented * t) @ start)[:size] + offset for t in sample_times]


def provenance(method, **extra):
    return {
        "generator": "benchmarks/reference/generateReferences.py",
        "method": method,
        "python": platform.python_version(),
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        **extra,
    }


def write(problem, content):
    path = BENCHMARKS / problem / "reference.json"
    path.write_text(json.dumps(content, indent=1) + "\n")
    print(f"Wrote benchmarks/{problem}/reference.json.")


def thermal():
    capacitance = {"A": 5.0e4, "B": 2.0e4, "C": 8.0e4, "D": 3.0e4}
    initial = {"A": 293.15, "B": 295.15, "C": 290.15, "D": 300.15}
    conductances = [("A", "B", 20.0), ("B", "C", 15.0), ("C", "D", 10.0), ("A", "C", 5.0)]
    to_ambient = {"B": 4.0, "D": 8.0}
    ambient, power = 293.15, 500.0
    keys = ["A", "B", "C", "D"]
    n = len(keys)
    matrix = np.zeros((n + 1, n + 1))
    forcing = np.zeros(n + 1)
    for left, right, g in conductances:
        i, j = keys.index(left), keys.index(right)
        matrix[i, j] += g / capacitance[left]
        matrix[i, i] -= g / capacitance[left]
        matrix[j, i] += g / capacitance[right]
        matrix[j, j] -= g / capacitance[right]
    for key, g in to_ambient.items():
        i = keys.index(key)
        matrix[i, i] -= g / capacitance[key]
        forcing[i] += g * ambient / capacitance[key]
        matrix[n, i] += g  # heat lost to ambient, dQ/dt = G (T - T_amb)
        forcing[n] -= g * ambient
    forcing[0] += power / capacitance["A"]
    sample_times = times(16384, 256)
    states = affine(matrix, forcing, [initial[k] for k in keys] + [0.0], sample_times, offset=[ambient] * n + [0.0])
    write("thermal/rcNetwork", {
        "description": "Thermal RC network: temperatures of masses A, B, C, D (K) and heat lost to ambient (J).",
        "provenance": provenance("scipy.linalg.expm of the augmented matrix [[A, b], [0, 0]], in temperatures above ambient"),
        "cases": {"transient": {"columns": ["T_A", "T_B", "T_C", "T_D", "Q_lost"], "times": sample_times, "states": [list(map(float, s)) for s in states]}},
    })


def rlc():
    source = 10.0

    def series():
        r, l, c = 2.0, 10e-3, 100e-6
        matrix = np.array([[-r / l, -1 / l, 0], [1 / c, 0, 0], [1, 0, 0]])
        sample_times = times(2 ** -5, 2 ** -11)
        rows = []
        for i, v, q in affine(matrix, [source / l, 0, 0], [0, 0, 0], sample_times):
            rows.append([float(i), float(v), float(source * q - 0.5 * l * i * i - 0.5 * c * v * v)])
        return {"columns": ["i", "v_C", "E_dissipated"], "times": sample_times, "states": rows}

    def coupled():
        r1, l1, c1 = 2.0, 10e-3, 100e-6
        r2, l2, c2 = 1.0, 20e-3, 50e-6
        rc = 20.0
        # x = [i1, v1, q1, i2, v2]
        matrix = np.array([
            [-r1 / l1, -1 / l1, 0, 0, 0],
            [1 / c1, -1 / (rc * c1), 0, 0, 1 / (rc * c1)],
            [1, 0, 0, 0, 0],
            [0, 0, 0, -r2 / l2, -1 / l2],
            [0, 1 / (rc * c2), 0, 1 / c2, -1 / (rc * c2)],
        ])
        sample_times = times(2 ** -5, 2 ** -11)
        rows = []
        for i1, v1, q1, i2, v2 in affine(matrix, [source / l1, 0, 0, 0, 0], [0] * 5, sample_times):
            stored = 0.5 * (l1 * i1 * i1 + c1 * v1 * v1 + l2 * i2 * i2 + c2 * v2 * v2)
            rows.append([float(i1), float(v1), float(i2), float(v2), float(source * q1 - stored)])
        return {"columns": ["i1", "v1", "i2", "v2", "E_dissipated"], "times": sample_times, "states": rows}

    write("electrical/rlcCircuits", {
        "description": "RLC circuits from rest under a 10 V step: currents (A), capacitor voltages (V) and total energy dissipated (J).",
        "provenance": provenance("scipy.linalg.expm of the augmented matrix, energy dissipated from the energy balance V q - stored"),
        "cases": {"series": series(), "coupled": coupled()},
    })


def pendulum():
    g, length, theta0 = 9.81, 1.0, 2.0
    omega0 = math.sqrt(g / length)
    k = math.sin(theta0 / 2)
    quarter = float(ellipk(k * k))
    sample_times = times(16, 2 ** -4)
    elliptic = []
    for t in sample_times:
        sn, cn, _dn, _ph = ellipj(quarter - omega0 * t, k * k)
        elliptic.append([float(2 * math.asin(k * sn)), float(-2 * k * omega0 * cn)])

    def rhs(_t, y):
        return [y[1], -(g / length) * math.sin(y[0])]

    solution = solve_ivp(rhs, (0, sample_times[-1]), [theta0, 0.0], method="DOP853", t_eval=sample_times, rtol=RTOL, atol=ATOL)
    numeric = [[float(a), float(b)] for a, b in zip(solution.y[0], solution.y[1])]
    energy = [0.5 * length ** 2 * w * w - g * length * math.cos(th) for th, w in numeric]
    write("mechanical/pendulum", {
        "description": "Pendulum released from rest at 2 rad: angle (rad) and angular velocity (rad/s).",
        "provenance": provenance("scipy.special.ellipj (exact), and solve_ivp DOP853", rtol=RTOL, atol=ATOL,
                                 solveIvpEnergyDrift=max(abs(e - energy[0]) for e in energy) / (energy[0] + g * length),
                                 solveIvpEvaluations=int(solution.nfev)),
        "cases": {
            "elliptic": {"columns": ["theta", "omega"], "times": sample_times, "states": elliptic},
            "solveIvp": {"columns": ["theta", "omega"], "times": sample_times, "states": numeric},
        },
    })


def lotka_volterra():
    alpha, beta, delta, gamma = 1.1, 0.4, 0.1, 0.4
    start = [10.0, 10.0]
    sample_times = times(512, 0.5)

    def rhs(_t, y):
        x, p = y
        return [alpha * x - beta * x * p, delta * x * p - gamma * p]

    solution = solve_ivp(rhs, (0, sample_times[-1]), start, method="DOP853", t_eval=sample_times, rtol=RTOL, atol=ATOL)
    states = [[float(a), float(b)] for a, b in zip(solution.y[0], solution.y[1])]
    phase_times = times(32, 2 ** -4)
    phase = solve_ivp(rhs, (0, phase_times[-1]), start, method="DOP853", t_eval=phase_times, rtol=RTOL, atol=ATOL)

    def invariant(x, p):
        return delta * x - gamma * math.log(x) + beta * p - alpha * math.log(p)

    scale = invariant(*start) - invariant(gamma / delta, alpha / beta)
    values = [invariant(x, p) for x, p in states]
    write("population/lotkaVolterra", {
        "description": "Lotka–Volterra prey and predator populations over 512 s.",
        "provenance": provenance("solve_ivp DOP853", rtol=RTOL, atol=ATOL, evaluations=int(solution.nfev),
                                 invariantDrift=max(abs(v - values[0]) for v in values) / scale),
        "cases": {
            "longRun": {"columns": ["prey", "predator"], "times": sample_times, "states": states},
            "phase": {"columns": ["prey", "predator"], "times": phase_times, "states": [[float(a), float(b)] for a, b in zip(phase.y[0], phase.y[1])]},
        },
    })


def pump_suction():
    """The incompressible pump suction line, index-1 form.

    Three inertial pipes in series from a tank (its surface pressure a capacitance of 1e-4 m^3/Pa) to a pump drawing
    Q_pump(t) = Q_mean pi min(1, t / t_ramp) max(0, sin(2 pi f t)). Pipe i: I_i Q_i' = P_up - P_down + S_i - F_i(Q_i), F_i the Darcy-Weisbach
    loss with Churchill's friction factor as the example writes it. Continuity at both junctions and at the pump, differentiated once,
    is Q1' = Q2' = Q3' = Q_pump'(t): from the consistent start (all at rest) the flows are Q_pump(t) itself, and the momentum equations give
    the three pressures from the accelerations, a linear system at every instant. The tank's pressure (P_tank' = -Q1 / C) and the NPSH
    readouts that follow the pump's pressure, h' = ((P_pump - P_vapour) k - h) / 0.05, P_avg' = P_pump - P_avg,
    h_design' = (h - 1 - h_design) / 0.05, are integrated by Radau between the demand's corners.
    """
    mean_flow, frequency, ramp_time = 0.00003753866734722222, 1.65, 1.0
    tank_capacitance = 1e-4
    static = [3678.75, 0.0, 0.0]
    inertance = [138689.54412240844, 9763743.906217555, 10569028.346925791]
    loss = [8304776811.3082285, 106799996672.38704, 8271106581094.391]
    reynolds = [2426142.4251813316, 2426142.4251813316, 9199707.693173142]
    roughness = [0.0002613567073170732, 0.0002613567073170732, 0.0009910404624277457]
    vapour, head_per_pascal = 23304.27965090906, 0.00006795786612300373
    start_pressure = 99973.98075094123

    def friction(i, q):
        re = reynolds[i] * abs(q) + 0.000001
        a = (2.457 * math.log(1 / ((7 / re) ** 0.9 + roughness[i]))) ** 16
        b = (37530 / re) ** 16
        return loss[i] * 8 * ((8 / re) ** 12 + (a + b) ** -1.5) ** (1 / 12) * q * q

    def demand(t, inside_half_wave):
        """The demand and its rate; on a half-wave's corner, the side the segment integrates."""
        phase = 2 * math.pi * frequency * t
        ramp, ramp_rate = (t / ramp_time, 1 / ramp_time) if t < ramp_time else (1.0, 0.0)
        wave, wave_rate = (max(0.0, math.sin(phase)), 2 * math.pi * frequency * math.cos(phase)) if inside_half_wave else (0.0, 0.0)
        return mean_flow * math.pi * ramp * wave, mean_flow * math.pi * (ramp_rate * wave + ramp * wave_rate)

    def pressures(t, tank, inside_half_wave):
        q, rate = demand(t, inside_half_wave)
        manifold = tank + static[0] - friction(0, q) - inertance[0] * rate
        branch = manifold + static[1] - friction(1, q) - inertance[1] * rate
        pump = branch + static[2] - friction(2, q) - inertance[2] * rate
        return q, manifold, branch, pump

    sample_times = times(20, 0.02)
    corners = sorted({ramp_time, *[k / (2 * frequency) for k in range(1, int(40 * frequency) + 1) if k / (2 * frequency) < 20]})
    edges = [0.0, *corners, 20.0]
    y = np.array([start_pressure, (start_pressure - vapour) * head_per_pascal, start_pressure, (start_pressure - vapour) * head_per_pascal - 1], dtype=float)
    atol = [1e-8, 1e-12, 1e-8, 1e-12]
    rows = {}
    evaluations = 0
    for begin, end in zip(edges[:-1], edges[1:]):
        inside_half_wave = math.sin(2 * math.pi * frequency * (begin + end) / 2) > 0

        def rhs(t, state):
            q, _manifold, _branch, pump = pressures(t, state[0], inside_half_wave)
            return [-q / tank_capacitance, ((pump - vapour) * head_per_pascal - state[1]) / 0.05, pump - state[2], (state[1] - 1 - state[3]) / 0.05]

        inside = [t for t in sample_times if begin <= t < end] + [end]
        solution = solve_ivp(rhs, (begin, end), y, method="Radau", t_eval=inside, rtol=RTOL, atol=atol)
        evaluations += int(solution.nfev)
        if not solution.success or abs(solution.t[-1] - end) > 1e-12:
            raise RuntimeError(f"Radau stopped in [{begin}, {end}]: {solution.message}")
        for index, t in enumerate(solution.t):
            if abs(t / 0.02 - round(t / 0.02)) > 1e-9:
                continue
            state = solution.y[:, index]
            q, manifold, branch, pump = pressures(t, state[0], inside_half_wave)
            # A sample on a corner (t = 10 s, where a half-wave ends) takes the value just before it, as the run's sample there does.
            rows.setdefault(round(t / 0.02), [q, q, q, manifold, branch, pump, float(state[0]), float(state[1]), float(state[2]), float(state[3])])
        y = solution.y[:, -1]
    states = [rows[index] for index in range(len(sample_times))]
    write("fluid/pumpSuction", {
        "description": "The incompressible pump suction line: the three pipes' flows (m^3/s), the manifold, branch and pump pressures (Pa), the tank's pressure (Pa), npshHead (m), pressureAveraged (Pa) and npshDesign (m).",
        "provenance": provenance("the index-1 form (continuity differentiated once): the flows equal the demand, the pressures from the momentum equations, "
                                 "the tank and the readouts by solve_ivp Radau between the demand's corners", rtol=RTOL, atol=atol, evaluations=evaluations),
        "cases": {
            "radau": {"columns": ["q1", "q2", "q3", "manifoldPressure", "branchPressure", "pumpPressure", "tankPressure", "npshHead", "pressureAveraged", "npshDesign"], "times": sample_times, "states": states},
        },
    })


PROBLEMS = {
    "thermal/rcNetwork": thermal,
    "electrical/rlcCircuits": rlc,
    "mechanical/pendulum": pendulum,
    "population/lotkaVolterra": lotka_volterra,
    "fluid/pumpSuction": pump_suction,
}

if __name__ == "__main__":
    import sys

    for name in sys.argv[1:] or PROBLEMS:
        PROBLEMS[name]()
