# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Writes what OMSimulator (OpenModelica's FMU simulator) computes for FMUs run in Model Exchange, for tests/engine/fmiModelExchangeImport.mjs
# to compare Konjugate's runs of the same binaries with, a second tool beside FMPy:
#   - "euler": OMSimulator's explicit Euler for strongly coupled systems, fixed step 2^-10;
#   - "cvode": OMSimulator's CVODE at relative tolerance 1e-10 (its absolute tolerance is its own).
# Each run records the named variables at every 0.125 s from 0 to 2 s.
#
#   python3 omsimulatorModelExchange.py <output json> <name>=<fmu path>:<variable>,<variable>... [...]
#
# Needs OMSimulator's Python package (Python 3.10 or later with lxml): PYTHONPATH=<OpenModelica>/lib/<platform>/omc. The check runs it only
# when KONJUGATE_OPENMODELICA_HOME names an OpenModelica installation (and KONJUGATE_OMSIMULATOR_PYTHON a Python that has lxml, else python3).

import json
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

from OMSimulator.capi import capi

STEP = 2.0 ** -10
INTERVAL = 0.125
STOP = 2.0
SYSTEM_SC = 2
SOLVERS = {'euler': 2, 'cvode': 3}

oms = capi()
oms.setLoggingLevel(0) if hasattr(oms, 'setLoggingLevel') else None
output = Path(sys.argv[1]).resolve()
work = Path(tempfile.mkdtemp())


# As FMPy 0.3.21, OMSimulator looks for an FMI 2.0 FMU's macOS binary in darwin64 only: the Reference FMUs carry their Apple Silicon
# binary under aarch64-darwin, so it is copied there in a copy of the archive.
def runnable(path):
    with zipfile.ZipFile(path) as archive:
        names = archive.namelist()
        if 'fmiVersion="2.0"' not in archive.read('modelDescription.xml').decode('utf-8', 'replace'):
            return str(Path(path).resolve())
        if not any(name.startswith('binaries/aarch64-darwin/') for name in names) or any(name.startswith('binaries/darwin64/') for name in names):
            return str(Path(path).resolve())
        copy = work / f'{len(list(work.iterdir()))}-{Path(path).name}'
        with zipfile.ZipFile(copy, 'w') as target:
            for name in names:
                target.writestr(name, archive.read(name))
                if name.startswith('binaries/aarch64-darwin/') and not name.endswith('/'):
                    target.writestr(name.replace('aarch64-darwin', 'darwin64', 1), archive.read(name))
        return str(copy)

arguments = [(argument.split('=', 1)[0], runnable(argument.split('=', 1)[1].rsplit(':', 1)[0]), argument.rsplit(':', 1)[1].split(',')) for argument in sys.argv[2:]]
results = {'step': STEP, 'interval': INTERVAL, 'stop': STOP, 'runs': []}
oms.setTempDirectory(str(work)) if hasattr(oms, 'setTempDirectory') else None
oms.setWorkingDirectory(str(work)) if hasattr(oms, 'setWorkingDirectory') else None

for name, fmu, variables in arguments:
    for solver, code in SOLVERS.items():
        model = f'm{len(results["runs"])}'
        assert oms.newModel(model).value == 0
        assert oms.addSystem(f'{model}.root', SYSTEM_SC).value == 0
        assert oms.addSubModel(f'{model}.root.fmu', fmu).value == 0
        oms.setSolver(f'{model}.root', code)
        if solver == 'euler':
            oms.setFixedStepSize(f'{model}.root', STEP)
        else:
            oms.setTolerance(f'{model}.root', 1e-10)
            oms.setVariableStepSize(f'{model}.root', 1e-6, 1e-12, INTERVAL)
        oms.setResultFile(model, '')
        oms.setStopTime(model, STOP)
        assert oms.instantiate(model).value == 0
        assert oms.initialize(model).value == 0
        times, values = [], {variable: [] for variable in variables}
        steps = round(STOP / INTERVAL)
        for index in range(steps + 1):
            time = index * INTERVAL
            if index:
                oms.stepUntil(model, time)
            times.append(oms.getTime(model)[0])
            for variable in variables:
                values[variable].append(oms.getReal(f'{model}.root.fmu.{variable}')[0])
        oms.terminate(model)
        oms.delete(model)
        results['runs'].append({'name': name, 'solver': solver, 'time': times, 'values': values})

shutil.rmtree(work, ignore_errors=True)
output.write_text(json.dumps(results, indent=1) + '\n')
