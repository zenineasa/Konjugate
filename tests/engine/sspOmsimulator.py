# Copyright © 2026 Zenin Easa Panthakkalakath
#
# OMSimulator's side of tests/engine/sspOmsimulator.mjs: for each SSP in the job (a JSON file named on the command line), what
# OMSimulator reads in it, its run of it and the package it saves back. Writes one JSON object to the job's `out` file (OMSimulator
# logs on standard output and its errors on standard error): { cases: [{ name, describe, run, resave }] }, each stage { ok: true, ... }
# or { ok: false, error }. One SSP a process: after a failed run OMSimulator cannot create another model. OMSimulator (OSMC-PL/GPL)
# is only run here, never shipped.

import json
import os
import sys
import traceback


def text(value):
    return None if value is None else str(value)


def cref(value):
    # A CRef prints as CRef['A.b']; its names joined by dots.
    names = getattr(value, 'names', None)
    if names is not None:
        return '.'.join(str(name) for name in names)
    shown = str(value)
    return shown[6:-2] if shown.startswith("CRef['") else shown


def connectors(item):
    return [{
        'name': cref(connector.name), 'kind': connector.causality.name, 'type': connector.signal_type.name,
        'unit': connector.unit, 'description': connector.description
    } for connector in (item.connectors or [])]


def values_of(item):
    # The start values a system or component holds, from its parameter bindings and its parameter set files, as OMSimulator has them.
    found = {}
    holder = getattr(item, 'value', None)
    start = getattr(holder, 'start_values', None) or {}
    for key, value in start.items():
        found[cref(key)] = text(value[0] if isinstance(value, (tuple, list)) else value)
    return found


def system_of(system):
    elements = []
    for name, element in (system.elements or {}).items():
        kind = type(element).__name__
        if kind == 'System':
            nested = system_of(element)
            nested['kind'] = 'system'
            elements.append(nested)
            continue
        elements.append({
            'kind': 'component', 'name': cref(name), 'source': text(getattr(element, 'fmuPath', None)),
            'implementation': text(getattr(element, 'implementation', None)), 'connectors': connectors(element),
            'values': values_of(element), 'parameterResources': [text(resource) for resource in (getattr(element, 'parameterResources', None) or [])]
        })
    return {
        'name': cref(system.name), 'connectors': connectors(system), 'elements': elements,
        'connections': [{
            'start': '.'.join(part for part in [cref(connection.startElement) if connection.startElement else '', cref(connection.startConnector)] if part),
            'end': '.'.join(part for part in [cref(connection.endElement) if connection.endElement else '', cref(connection.endConnector)] if part),
            'linear': None if connection.linearTransformation is None else {'factor': text(getattr(connection.linearTransformation, 'factor', None)), 'offset': text(getattr(connection.linearTransformation, 'offset', None))}
        } for connection in (system.connections or [])],
        'values': values_of(system),
        'parameterResources': [text(resource) for resource in (getattr(system, 'parameterResources', None) or [])]
    }


def describe(model):
    variant = model.activeVariant
    return {
        'ok': True, 'variants': list(model.getAllVariantNames()), 'system': system_of(variant.system),
        'units': [{'name': unit.name, 'baseUnit': {key: text(value) for key, value in (unit.baseUnits or {}).items()}} for unit in (variant.unitDefinitions or [])],
        'startTime': text(variant.startTime), 'stopTime': text(variant.stopTime)
    }


def parameter_paths(system, prefix):
    # Each parameter and input connector of each component (a parameter set may give either a value), as the path of names OMSimulator's CRef takes.
    paths = []
    for element in system['elements']:
        if element['kind'] == 'system':
            paths += parameter_paths(element, prefix + [element['name']])
            continue
        paths += [prefix + [element['name'], connector['name']] for connector in element['connectors'] if connector['kind'] in ('parameter', 'input')]
    return paths


def run(model, csv_path, step, output, stop, described):
    from OMSimulator import CRef
    instance = model.instantiate()
    instance.setResultFile(csv_path)
    instance.setFixedStepSize(step)
    instance.setStopTime(stop)
    # Every step, not every output interval: its rows before and after the connections pass values on show the order it ran in.
    instance.setLoggingInterval(step)
    instance.initialize()
    # The parameter values as OMSimulator applied them (its model-level getValue does not read a parameter set file; an initialized
    # instance does).
    values = {}
    if described.get('ok'):
        system = described['system']
        for path in parameter_paths(system, []):
            try:
                values['.'.join(path)] = instance.getValue(CRef(system['name'], *path))
            except BaseException as error:
                values['.'.join(path)] = f'unreadable: {error}'
    instance.simulate()
    instance.terminate()
    instance.delete()
    return {'ok': os.path.exists(csv_path), 'csv': csv_path, 'values': values}


def stage(work):
    try:
        return work()
    except BaseException as error:  # OMSimulator raises its own errors, some not Exceptions
        return {'ok': False, 'error': f'{type(error).__name__}: {error}', 'trace': traceback.format_exc(limit=4)}


def main():
    from OMSimulator import SSP
    job = json.load(open(sys.argv[1]))
    results = []
    for case in job['cases']:
        result = {'name': case['name']}
        temp = os.path.join(job['work'], case['name'] + '-tmp')
        os.makedirs(temp, exist_ok=True)
        opened = stage(lambda: {'ok': True, 'model': SSP(case['ssp'], temp_dir=temp)})
        if not opened['ok']:
            result['describe'] = opened
            results.append(result)
            continue
        model = opened['model']
        result['describe'] = stage(lambda: describe(model))
        result['run'] = stage(lambda: run(model, case['csv'], case['step'], case['output'], case['stop'], result['describe']))
        # Saved back from a freshly opened copy, so the run does not change what is saved.
        result['resave'] = stage(lambda: (SSP(case['ssp'], temp_dir=temp + '-save').export(case['resave']), {'ok': os.path.exists(case['resave']), 'ssp': case['resave']})[1])
        results.append(result)
    with open(job['out'], 'w') as file:
        json.dump({'cases': results}, file)


main()
