# Copyright © 2026 Zenin Easa Panthakkalakath
#
# FMPy's side of tests/engine/fmiModelExchangeExport.mjs, the checks of Model Exchange FMUs Konjugate exports (docs/proposals/modelExchange.md,
# Export). One JSON job in, one JSON result out:
#
#   python3 -E fmpyModelExchangeExport.py <job json> <output json>
#
# A job is { "fmu": path, "tasks": [...] }, each task one of:
#   - { "kind": "validate" }: FMPy's validate_fmu, its problems listed;
#   - { "kind": "probe", "points": [{ "time": t, "states": [x...] }] }: the FMU initialized, then at each point (time and continuous states set,
#     in Continuous-Time Mode, no event taken) its derivatives, event indicators and every variable it lists, read through FMU2Model or
#     FMU3Model: { "variables": [...], "points": [{ "derivatives", "indicators" }] } with the values at the start;
#   - { "kind": "directional", "points": [...] }: at each point the directional derivatives d der(x) / d x_j, column by column, and the same
#     by central differences of the derivatives (step 1e-6 of max(1, |x_j|));
#   - { "kind": "simulate", "solver": "Euler" | "CVode", "step": h, "start": t0 (0 unless given), "stop": T, "interval": dt, "tolerance": rtol, "fmiType": type }:
#     simulate_fmu in Model Exchange (or the type given: CoSimulation for a Co-Simulation export, whose step is h), recording every output
#     at every dt (the values after each instant's events) and the times it took events at;
#   - { "kind": "restore", "solver": "Euler", "step": h, "stop": T, "at": t, "serialize": bool }: run to t, take the FMU state, run on to T,
#     set it back (serialized and deserialized first with "serialize"), run on again: both continuations' states at T, for "to the bit";
#   - { "kind": "script", "ops": [...] }: one instance driven call by call, each op's outcome recorded: start (instantiated, setup and
#     Initialization Mode at "startTime", then, unless "init", out of it with its event loop and into Continuous-Time Mode), get (variables by
#     name), derivatives, indicators, exitInit, enterEvent, update (one newDiscreteStates/updateDiscreteStates), eventLoop (updates until no
#     more is asked), continuous, completed (a completed integrator step), set (a variable by name), time, states, save (the FMU state taken and serialized, hex), load (hex, or
#     without it the last state saved in this script, deserialized and set: "ok" or the error), each a failure recorded as { "error" }
#     rather than ending the job.
#
# An FMI 2.0 FMU carrying its Apple Silicon binary only under aarch64-darwin has it copied to darwin64 for FMPy 0.3.21 to find, as in
# fmpyModelExchange.py.

import ctypes
import json
import platform
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

# FMPy runs an FMU's ARM Linux or Windows binary (binaries/aarch64-linux) only with this, as the other FMU checks' drivers do
# (tests/engine/fixtures/fmpyPlatforms.py): its FMI 2.0 loader looks only in binaries/linux64, the x86-64 folder. Changes nothing elsewhere.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import fmpy  # noqa: E402
import fmpyPlatforms  # noqa: E402,F401
from fmpy import read_model_description, simulate_fmu  # noqa: E402
from fmpy.validation import validate_fmu  # noqa: E402

job = json.load(open(sys.argv[1]))
fmu = job['fmu']
directory = Path(tempfile.mkdtemp()) / Path(fmu).stem
with zipfile.ZipFile(fmu) as archive:
    archive.extractall(directory)
description = read_model_description(str(directory))
apple_silicon = directory / 'binaries' / 'aarch64-darwin'
if description.fmiVersion == '2.0' and sys.platform == 'darwin' and platform.machine() == 'arm64' and apple_silicon.is_dir():
    shutil.copytree(apple_silicon, directory / 'binaries' / 'darwin64', dirs_exist_ok=True)
fmi3 = description.fmiVersion.startswith('3')
identifier = description.modelExchange.modelIdentifier if description.modelExchange else None
states = [variable.derivative for variable in description.modelVariables if variable.derivative is not None]
derivatives = [variable for variable in description.modelVariables if variable.derivative is not None]
indicator_count = description.numberOfEventIndicators or 0
listed = [variable for variable in description.modelVariables if variable.causality != 'independent' and variable.type in ('Real', 'Float64')]


def doubles(values):
    return (ctypes.c_double * max(1, len(values)))(*values)


initial_update = [None]


def started(start_time=0.0, init=False):
    if fmi3:
        from fmpy.fmi3 import FMU3Model
        model = FMU3Model(guid=description.guid, unzipDirectory=str(directory), modelIdentifier=identifier, instanceName='probe')
        model.instantiate()
        model.enterInitializationMode(startTime=start_time)
        if init:
            return model
        model.exitInitializationMode()
        while True:
            update = model.updateDiscreteStates()
            if not update[0]:
                break
        initial_update[0] = update
        model.enterContinuousTimeMode()
    else:
        from fmpy.fmi2 import FMU2Model
        model = FMU2Model(guid=description.guid, unzipDirectory=str(directory), modelIdentifier=identifier, instanceName='probe')
        model.instantiate()
        model.setupExperiment(startTime=start_time)
        model.enterInitializationMode()
        if init:
            return model
        model.exitInitializationMode()
        while True:
            update = model.newDiscreteStates()
            if not update[0]:
                break
        initial_update[0] = update
        model.enterContinuousTimeMode()
    return model


def get_reals(model, references):
    return list(model.getFloat64(references)) if fmi3 else list(model.getReal(references))


def at_point(model, point):
    model.setTime(point['time'])
    if fmi3:
        model.setContinuousStates(doubles(point['states']), len(states))
    else:
        model.setContinuousStates(doubles(point['states']), len(states))


def read_derivatives(model):
    values = (ctypes.c_double * max(1, len(states)))()
    if fmi3:
        model.getContinuousStateDerivatives(values, len(states))
    else:
        model.getDerivatives(values, len(states))
    return list(values)[:len(states)]


def read_indicators(model):
    values = (ctypes.c_double * max(1, indicator_count))()
    if indicator_count:
        model.getEventIndicators(values, indicator_count)
    return list(values)[:indicator_count]


def directional(model, seed_index):
    unknowns = [variable.valueReference for variable in derivatives]
    knowns = [states[seed_index].valueReference]
    if fmi3:
        return list(model.getDirectionalDerivative(unknowns, knowns, [1.0]))
    return list(model.getDirectionalDerivative(unknowns, knowns, [1.0]))


results = {'fmpy': fmpy.__version__, 'fmiVersion': description.fmiVersion, 'tasks': []}
for task in job['tasks']:
    if task['kind'] == 'validate':
        results['tasks'].append({'kind': 'validate', 'problems': [str(problem) for problem in validate_fmu(fmu)]})
    elif task['kind'] == 'identity':
        # Instantiated with no identity, another model's and its own: whether each gave an instance, and (FMI 3.0) what was logged.
        resource = (directory / 'resources').as_uri().encode('utf-8')
        given = {}
        for name, token in (('none', None), ('other', b'{another-model}'), ('own', description.guid.encode('utf-8'))):
            messages = []
            if fmi3:
                from fmpy.fmi3 import FMU3Model, fmi3LogMessageCallback
                model = FMU3Model(guid=description.guid, unzipDirectory=str(directory), modelIdentifier=identifier, instanceName='probe')
                callback = fmi3LogMessageCallback(lambda environment, status, category, message: messages.append(message.decode('utf-8')))
                instance = model.fmi3InstantiateModelExchange(b'probe', token, resource, False, False, None, callback)
                if instance:
                    model.fmi3FreeInstance(instance)
            else:
                from fmpy.fmi2 import FMU2Model, defaultCallbacks, fmi2ModelExchange
                model = FMU2Model(guid=description.guid, unzipDirectory=str(directory), modelIdentifier=identifier, instanceName='probe')
                instance = model.fmi2Instantiate(b'probe', fmi2ModelExchange, token, resource, ctypes.byref(defaultCallbacks), False, False)
                if instance:
                    model.fmi2FreeInstance(instance)
            given[name] = {'instance': bool(instance), 'messages': messages}
        results['tasks'].append({'kind': 'identity', 'given': given})
    elif task['kind'] == 'probe':
        model = started()
        start = get_reals(model, [variable.valueReference for variable in listed])
        points = []
        for point in task['points']:
            at_point(model, point)
            points.append({'derivatives': read_derivatives(model), 'indicators': read_indicators(model)})
        model.terminate()
        model.freeInstance()
        results['tasks'].append({'kind': 'probe', 'variables': [variable.name for variable in listed], 'start': start, 'points': points})
    elif task['kind'] == 'directional':
        model = started()
        points = []
        for point in task['points']:
            columns = []
            differences = []
            for index in range(len(states)):
                at_point(model, point)
                columns.append(directional(model, index))
                step = 1e-6 * max(1.0, abs(point['states'][index]))
                up = list(point['states'])
                up[index] += step
                at_point(model, {'time': point['time'], 'states': up})
                above = read_derivatives(model)
                down = list(point['states'])
                down[index] -= step
                at_point(model, {'time': point['time'], 'states': down})
                below = read_derivatives(model)
                differences.append([(a - b) / (2 * step) for a, b in zip(above, below)])
            points.append({'columns': columns, 'differences': differences})
        model.terminate()
        model.freeInstance()
        results['tasks'].append({'kind': 'directional', 'points': points})
    elif task['kind'] == 'simulate':
        outputs = [variable.name for variable in description.modelVariables if variable.causality == 'output']
        options = {'relative_tolerance': task['tolerance']} if task.get('tolerance') else {}
        start = task.get('start', 0.0)
        fmi_type = task.get('fmiType', 'ModelExchange')
        # FMPy 0.3.32's Model Exchange loop steps its Euler once per output interval, whatever step_size says (0.3.21 took step_size):
        # Euler is asked for outputs every step, so it steps at "step" in both, and only the samples on the task's interval are kept below.
        euler_steps = fmi_type == 'ModelExchange' and task['solver'] == 'Euler'
        result = simulate_fmu(str(directory), fmi_type=fmi_type, solver=task['solver'], step_size=task['step'], start_time=start, stop_time=task['stop'],
                              output_interval=task['step'] if euler_steps else task['interval'], output=outputs, record_events=True, **options)
        times = [float(time) for time in result['time']]
        events = sorted({times[index] for index in range(1, len(times)) if times[index] == times[index - 1]})
        interval = task['interval']
        last = {}
        for index, time in enumerate(times):
            if abs((time - start) / interval - round((time - start) / interval)) < 1e-9:
                last[round((time - start) / interval)] = index
        keep = [last[key] for key in sorted(last)]
        results['tasks'].append({'kind': 'simulate', 'solver': task['solver'], 'events': events, 'time': [times[index] for index in keep],
                                 'values': {name: [float(result[name][index]) for index in keep] for name in outputs}})
    elif task['kind'] == 'restore':
        # Fixed-step forward Euler by hand, events taken at step ends where an indicator changed domain (z > 0 against z <= 0), time events
        # at the step reaching them, as FMPy's Euler takes them.
        model = started()
        h, stop, at = task['step'], task['stop'], task['at']
        count = len(states)

        def get_states():
            values = (ctypes.c_double * max(1, count))()
            model.getContinuousStates(values, count)
            return list(values)[:count]

        next_event = [initial_update[0][5] if initial_update[0][4] else None]

        def event_update():
            model.enterEventMode()
            while True:
                update = model.updateDiscreteStates() if fmi3 else model.newDiscreteStates()
                if not update[0]:
                    break
            next_event[0] = update[5] if update[4] else None
            model.enterContinuousTimeMode()

        def step_to(time, end):
            previous = [value > 0 for value in read_indicators(model)]
            while time < end - 1e-12:
                x = get_states()
                dx = read_derivatives(model)
                time = time + h
                model.setTime(time)
                model.setContinuousStates(doubles([a + h * b for a, b in zip(x, dx)]), count)
                now = [value > 0 for value in read_indicators(model)]
                if now != previous or (next_event[0] is not None and time >= next_event[0] - 1e-12):
                    event_update()
                    now = [value > 0 for value in read_indicators(model)]
                previous = now
            return time

        time = step_to(0.0, at)
        state = model.getFMUState() if fmi3 else model.getFMUstate()
        if task.get('serialize'):
            serialized = model.serializeFMUState(state) if fmi3 else model.serializeFMUstate(state)
            state = model.deserializeFMUState(serialized) if fmi3 else model.deSerializeFMUstate(serialized)
        next_at_state = next_event[0]
        model.setTime(time)
        step_to(time, stop)
        first = get_states()
        if fmi3:
            model.setFMUState(state)
        else:
            model.setFMUstate(state)
        next_event[0] = next_at_state
        model.setTime(time)
        step_to(time, stop)
        second = get_states()
        results['tasks'].append({'kind': 'restore', 'first': first, 'second': second})
    elif task['kind'] == 'script':
        by_name = {variable.name: variable.valueReference for variable in description.modelVariables}
        model = None
        saved = None
        records = []
        for op in task['ops']:
            kind = op['op']
            try:
                if kind == 'start':
                    model = started(op.get('startTime', 0.0), op.get('init', False))
                    records.append('ok')
                elif kind == 'get':
                    records.append(get_reals(model, [by_name[name] for name in op['names']]))
                elif kind == 'derivatives':
                    records.append(read_derivatives(model))
                elif kind == 'indicators':
                    records.append(read_indicators(model))
                elif kind == 'exitInit':
                    model.exitInitializationMode()
                    records.append('ok')
                elif kind == 'enterEvent':
                    model.enterEventMode()
                    records.append('ok')
                elif kind == 'update':
                    update = model.updateDiscreteStates() if fmi3 else model.newDiscreteStates()
                    records.append([bool(update[0]), bool(update[3] if fmi3 else update[3]), bool(update[4]), float(update[5])])
                elif kind == 'eventLoop':
                    while True:
                        update = model.updateDiscreteStates() if fmi3 else model.newDiscreteStates()
                        if not update[0]:
                            break
                    records.append([bool(update[4]), float(update[5])])
                elif kind == 'continuous':
                    model.enterContinuousTimeMode()
                    records.append('ok')
                elif kind == 'completed':
                    model.completedIntegratorStep()
                    records.append('ok')
                elif kind == 'set':
                    reference = [by_name[op['name']]]
                    if fmi3:
                        model.setFloat64(reference, [op['value']])
                    else:
                        model.setReal(reference, [op['value']])
                    records.append('ok')
                elif kind == 'time':
                    model.setTime(op['value'])
                    records.append('ok')
                elif kind == 'states':
                    model.setContinuousStates(doubles(op['values']), len(states))
                    records.append('ok')
                elif kind == 'save':
                    state = model.getFMUState() if fmi3 else model.getFMUstate()
                    serialized = model.serializeFMUState(state) if fmi3 else model.serializeFMUstate(state)
                    saved = serialized
                    records.append(serialized.hex())
                elif kind == 'load':
                    serialized = bytes.fromhex(op['hex']) if 'hex' in op else saved
                    state = model.deserializeFMUState(serialized) if fmi3 else model.deSerializeFMUstate(serialized)
                    if fmi3:
                        model.setFMUState(state)
                    else:
                        model.setFMUstate(state)
                    records.append('ok')
                else:
                    raise ValueError('unknown op ' + kind)
            except Exception as error:
                records.append({'error': str(error)})
        results['tasks'].append({'kind': 'script', 'records': records})
json.dump(results, open(sys.argv[2], 'w'))
