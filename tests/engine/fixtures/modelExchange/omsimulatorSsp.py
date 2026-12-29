# Copyright © 2026 Zenin Easa Panthakkalakath
#
# OMSimulator's runs of SSP packages with Model Exchange components, for tests/engine/sspModelExchange.mjs to compare Konjugate's runs of the
# same packages with (docs/proposals/modelExchange.md, stage 3). OMSimulator reads an SSP component's implementation attribute and runs a
# Model Exchange component in a strongly coupled system with an ODE solver of its own (CVODE unless told otherwise); each case names the
# solver given to every Model Exchange component:
#   - "euler": OMSimulator's explicit Euler, fixed step `step`;
#   - "cvode": CVODE at relative tolerance 1e-5, OMSimulator's step settings otherwise (its CVODE fails at once, flag -3, at 1e-6 or tighter on
#     these FMUs, whatever the step settings).
# A case may also say "relativeTolerance" (CVODE's, instead of 1e-5) and "algLoopSolver" ("kinsol" or "fixedpoint": how OMSimulator
# solves an algebraic loop between components, given as its --algLoopSolver option; tests/engine/modelExchangeLoops.mjs).
# Each run records the named variables (paths of names inside the system: component, variable) at every `interval` from 0 to `stop`, read
# with getValue after stepUntil, so the doubles are OMSimulator's own, not a result file's printed digits.
#
#   python3 omsimulatorSsp.py <job json>
#
# The job: { "out": <output json>, "work": <folder>, "cases": [{ "name", "ssp", "solver", "step", "interval", "stop", "exchange":
# [component, ...], "variables": [[component, variable], ...] }] }. Writes { "runs": [{ "name", "solver", "ok", "time", "values": {
# "component.variable": [...] } } or { "name", "ok": false, "error" }] }. Needs OMSimulator's Python package (OpenModelica's, with
# PYTHONPATH=<OpenModelica>/lib/<platform>/omc, and a Python 3.10 or later with lxml). OMSimulator (OSMC-PL/GPL) is only run here, never
# shipped.

import json
import os
import sys
import traceback

from OMSimulator import SSP, CRef, Capi


def run(case):
    temp = os.path.join(case['work'], case['name'] + '-' + case['solver'])
    os.makedirs(temp, exist_ok=True)
    if case.get('algLoopSolver'):
        Capi.setCommandLineOption('--algLoopSolver=' + case['algLoopSolver'])
    model = SSP(case['ssp'], temp_dir=temp)
    system = str(model.activeVariant.system.name)
    solver = {'name': 'konjugateCheck', 'method': case['solver']}
    if case['solver'] == 'euler':
        solver['fixedStepSize'] = case['step']
    else:
        solver.update({'relativeTolerance': case.get('relativeTolerance', 1e-5)})
    model.newSolver(solver)
    for component in case['exchange']:
        model.setSolver(CRef(system, component), 'konjugateCheck')
    instance = model.instantiate()
    instance.setResultFile(os.path.join(temp, 'result.csv'))
    instance.setFixedStepSize(case['step'])
    instance.setStopTime(case['stop'])
    instance.initialize()
    times, values = [], {'.'.join(path): [] for path in case['variables']}
    steps = round(case['stop'] / case['interval'])
    for index in range(steps + 1):
        if index:
            instance.stepUntil(index * case['interval'])
        times.append(instance.getTime())
        for path in case['variables']:
            values['.'.join(path)].append(instance.getValue(CRef(system, *path)))
    instance.terminate()
    instance.delete()
    return {'name': case['name'], 'solver': case['solver'], 'ok': True, 'time': times, 'values': values}


def main():
    job = json.load(open(sys.argv[1]))
    runs = []
    for case in job['cases']:
        try:
            runs.append(run({**case, 'work': job['work']}))
        except BaseException as error:  # OMSimulator raises its own errors, some not Exceptions
            runs.append({'name': case['name'], 'solver': case['solver'], 'ok': False, 'error': f'{type(error).__name__}: {error}', 'trace': traceback.format_exc(limit=6)})
    with open(job['out'], 'w') as file:
        json.dump({'runs': runs}, file)


main()
