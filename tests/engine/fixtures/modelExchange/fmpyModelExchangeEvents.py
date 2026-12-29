# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Writes fmpyModelExchangeEvents.json: what FMPy's fixed-step forward Euler computes for Model Exchange FMUs with events, for
# tests/engine/fmiModelExchangeEvents.mjs to compare Konjugate's Euler with (docs/proposals/modelExchange.md, stage 2 tests). The step is
# 2^-10 (every h * dx then exact in binary, so a fused multiply-add changes nothing). FMPy's Euler takes a state event at the end of the
# step its indicator changed sign in (a zero counting as a change from either side), and a time event at the end of the step reaching it;
# Konjugate's Euler does the same at its substep ends. Each run records, at every 0.125 s from 0 to its stop time, every continuous state
# and output as they are after that instant's events, and the times FMPy took an event at.
#
#   python3 -E fmpyModelExchangeEvents.py <output json> <stop time> <name>=<fmu path> [<name>=<fmu path> ...]
#
# Run with FMPy 0.3.21 on Apple Silicon for the committed file (the Reference FMUs 0.0.42 BouncingBall and Stair, FMI 2.0 and 3.0); elsewhere
# the check runs this script itself where FMPy is installed. As in fmpyModelExchange.py, an FMI 2.0 FMU carrying its Apple Silicon binary
# only under aarch64-darwin has it copied to darwin64 for FMPy 0.3.21 to find.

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
STOP = float(sys.argv[2])
results = {'fmpy': fmpy.__version__, 'step': STEP, 'interval': INTERVAL, 'stop': STOP, 'runs': []}

for argument in sys.argv[3:]:
    name, fmu = argument.split('=', 1)
    path = Path(tempfile.mkdtemp()) / Path(fmu).stem
    with zipfile.ZipFile(fmu) as archive:
        archive.extractall(path)
    description = read_model_description(str(path))
    apple_silicon = path / 'binaries' / 'aarch64-darwin'
    if description.fmiVersion == '2.0' and sys.platform == 'darwin' and platform.machine() == 'arm64' and apple_silicon.is_dir():
        shutil.copytree(apple_silicon, path / 'binaries' / 'darwin64', dirs_exist_ok=True)
    states = [variable.derivative.name for variable in description.modelVariables if variable.derivative is not None]
    outputs = [variable.name for variable in description.modelVariables if variable.causality == 'output']
    record = list(dict.fromkeys(states + outputs))
    result = simulate_fmu(str(path), fmi_type='ModelExchange', solver='Euler', step_size=STEP, stop_time=STOP, output_interval=INTERVAL, output=record, record_events=True)
    times = [float(time) for time in result['time']]
    # FMPy records the values before and after each event at its time: a time recorded twice is an event's.
    events = sorted({times[index] for index in range(1, len(times)) if times[index] == times[index - 1]})
    last = {}
    for index, time in enumerate(times):
        if abs(time / INTERVAL - round(time / INTERVAL)) < 1e-12:
            last[round(time / INTERVAL)] = index
    keep = [last[key] for key in sorted(last)]
    results['runs'].append({
        'name': name, 'fmiVersion': description.fmiVersion, 'solver': 'euler',
        'time': [times[index] for index in keep],
        'values': {variable: [float(result[variable][index]) for index in keep] for variable in record},
        'events': events
    })
    shutil.rmtree(path.parent, ignore_errors=True)

Path(sys.argv[1]).write_text(json.dumps(results, indent=1) + '\n')
