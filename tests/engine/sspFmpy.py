# Copyright © 2026 Zenin Easa Panthakkalakath
#
# Runs SSP packages with FMPy's SSP support (fmpy.ssp.simulation.simulate_ssp, which reads SSP 1.0), for tests/engine/sspFmpy.mjs.
# simulate_ssp applies a parameter set only when it is given one (it reads the system's ParameterBindings but does not apply them), so
# the system's own bound parameter sets are read with FMPy's reader and given to it, as its API asks.
# Reads a JSON list of { "name", "path", "stop", "step" } from the file named by argv[1] and writes, to the file named by argv[2],
# { name: { "time": [...], "columns": { "Component.variable": [...] } } } or { name: { "error": "..." } }.

import json
import sys
import traceback

from fmpy.ssp.simulation import simulate_ssp
from fmpy.ssp.ssd import ParameterSet, read_ssd


def system_parameters(path):
    ssd = read_ssd(path)
    merged = ParameterSet(name='system')
    for binding in ssd.system.parameterBindings:
        for parameter_set in binding.parameterValues:
            for parameter in parameter_set.parameters:
                if binding.prefix:
                    parameter.name = binding.prefix + parameter.name
                merged.parameters.append(parameter)
    return merged if merged.parameters else None


def main():
    with open(sys.argv[1], encoding='utf-8') as handle:
        jobs = json.load(handle)
    results = {}
    for job in jobs:
        try:
            result = simulate_ssp(job['path'], stop_time=job['stop'], step_size=job['step'], parameter_set=system_parameters(job['path']))
            names = result.dtype.names
            results[job['name']] = {
                'time': [float(value) for value in result['time']],
                'columns': {name: [float(value) for value in result[name]] for name in names if name != 'time'}
            }
        except Exception as error:  # noqa: BLE001 -- every failure is reported by name to the test, which decides
            results[job['name']] = {'error': f'{type(error).__name__}: {error}', 'trace': traceback.format_exc(limit=3)}
    with open(sys.argv[2], 'w', encoding='utf-8') as handle:
        json.dump(results, handle)


main()
