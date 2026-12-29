# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Writes fmpyModelExchange.json: what FMPy computes for FMUs run in Model Exchange, for tests/engine/fmiModelExchangeImport.mjs to
# compare Konjugate's runs of the same binaries with (docs/proposals/modelExchange.md, stage 1 tests):
#   - "euler": FMPy's fixed-step forward Euler, step 2^-10 (every h * dx then exact in binary, so a fused multiply-add changes nothing);
#   - "cvode": FMPy's CVODE (where FMPy has SUNDIALS for this computer; FMPy 0.3.21 has none for Apple Silicon) at relative tolerance 1e-10 and absolute tolerance 1e-10 times each state's nominal (FMPy's own rule).
# Each run records every continuous state at every 0.125 s from 0 to its stop time.
#
#   python3 -E fmpyModelExchange.py <output json> <name>=<fmu path>[|<variable>=<value>,...] [<name>=<fmu path>... ...]
#
# Values after a bar are start values (an input held at it through the run: tests/engine/modelExchangeLoops.mjs runs each FMU of a loop
# alone so).
#
# Run with FMPy 0.3.21 on Apple Silicon for the committed file (the Reference FMUs 0.0.42 Dahlquist and VanDerPol, FMI 2.0 and 3.0),
# which the check uses there; elsewhere the check runs this script itself, so FMPy runs the very binary Konjugate runs. As in
# ../referenceFmus/fmpyReference.py, an FMI 2.0 FMU carrying its Apple Silicon binary only under aarch64-darwin has it copied to darwin64
# for FMPy 0.3.21 to find.

import json
import platform
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here.parent))

import fmpy  # noqa: E402
import fmpyPlatforms  # noqa: E402,F401
from fmpy import read_model_description, simulate_fmu  # noqa: E402

STEP = 2.0 ** -10
INTERVAL = 0.125
STOP = 2.0
results = {'fmpy': fmpy.__version__, 'step': STEP, 'interval': INTERVAL, 'stop': STOP, 'runs': []}

for argument in sys.argv[2:]:
    name, fmu = argument.split('=', 1)
    fmu, _, given = fmu.partition('|')
    start_values = {key: float(value) for key, value in (item.split('=', 1) for item in given.split(',') if item)}
    path = Path(tempfile.mkdtemp()) / Path(fmu).stem
    with zipfile.ZipFile(fmu) as archive:
        archive.extractall(path)
    description = read_model_description(str(path))
    apple_silicon = path / 'binaries' / 'aarch64-darwin'
    if description.fmiVersion == '2.0' and sys.platform == 'darwin' and platform.machine() == 'arm64' and apple_silicon.is_dir():
        shutil.copytree(apple_silicon, path / 'binaries' / 'darwin64', dirs_exist_ok=True)
    states = [variable.name for variable in description.modelVariables if variable.derivative is None and any(
        derivative.derivative is variable for derivative in description.modelVariables if derivative.derivative is not None)]
    if description.fmiVersion != '2.0':
        states = [variable.derivative.name for variable in description.modelVariables if variable.derivative is not None]
    outputs = [variable.name for variable in description.modelVariables if variable.causality == 'output']
    record = list(dict.fromkeys(states + outputs))
    for solver, options in [('euler', {'solver': 'Euler', 'step_size': STEP}), ('cvode', {'solver': 'CVode', 'relative_tolerance': 1e-10})]:
        try:
            result = simulate_fmu(str(path), fmi_type='ModelExchange', stop_time=STOP, output_interval=INTERVAL, output=record, start_values=start_values, **options)
        except OSError as error:
            # FMPy 0.3.21 carries no SUNDIALS for Apple Silicon (its CVODE loads only x86_64 libraries): said in the file, and the check
            # then compares with OMSimulator's CVODE alone.
            results.setdefault('unavailable', {})[solver] = 'FMPy has no SUNDIALS libraries for this computer'
            continue
        keep = [index for index, time in enumerate(result['time']) if abs(time / INTERVAL - round(time / INTERVAL)) < 1e-9]
        results['runs'].append({
            'name': name, 'fmiVersion': description.fmiVersion, 'solver': solver,
            'time': [float(result['time'][index]) for index in keep],
            'values': {variable: [float(result[variable][index]) for index in keep] for variable in record}
        })
    shutil.rmtree(path.parent, ignore_errors=True)

Path(sys.argv[1]).write_text(json.dumps(results, indent=1) + '\n')
