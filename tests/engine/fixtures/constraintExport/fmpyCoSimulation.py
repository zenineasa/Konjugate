# Copyright © 2026 Zenin Easa Panthakkalakath
#
# FMPy's side of tests/engine/constraintExport.mjs for a Co-Simulation FMU with algebraic states (docs/proposals/algebraicConstraints.md,
# Code export, FMU export and SSP export): one instance stepped call by call, so a parameter can be changed between two steps and the FMU
# state taken and set back. One JSON job in, one JSON result out:
#
#   python3 -E fmpyCoSimulation.py <job json> <output json>
#
# The job: { "fmu": path, "step": h, "stop": T, "changes": [{ "time": t, "name": parameter, "value": v }], "restoreAt": t or null }.
# The instance is stepped from 0 by h (its time summed step by step, as a host does), each change set just before the step that starts at
# its time; every output is read after each step: { "time": [...], "values": { name: [...] } }. With "restoreAt", the FMU state is taken at
# that time, the run goes on to T, the state is set back and the run goes on to T again: { "first": [...], "second": [...] }, the outputs
# at T both times, for "to the bit". With "script", the instance driven call by call from 0: each entry ["step"] (a step of h), ["get"]
# (the FMU state taken), ["set"] (the state taken set back, the time with it), ["write", name, value] or ["read"] (the outputs read):
# { "reads": [[...], ...], "names": [...] }.
#
# An FMI 2.0 FMU carrying its Apple Silicon binary only under aarch64-darwin has it copied to darwin64 for FMPy 0.3.21 to find.

import json
import platform
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

from fmpy import read_model_description
from fmpy.fmi2 import FMU2Slave
from fmpy.fmi3 import FMU3Slave


def main(job_path, out_path):
    job = json.loads(Path(job_path).read_text())
    work = Path(tempfile.mkdtemp())
    try:
        with zipfile.ZipFile(job['fmu']) as archive:
            archive.extractall(work)
        apple = work / 'binaries' / 'aarch64-darwin'
        if platform.system() == 'Darwin' and apple.is_dir() and not (work / 'binaries' / 'darwin64').exists():
            shutil.copytree(apple, work / 'binaries' / 'darwin64')
        description = read_model_description(str(work))
        version = description.fmiVersion
        identifier = description.coSimulation.modelIdentifier
        variables = {variable.name: variable for variable in description.modelVariables}
        outputs = [variable for variable in description.modelVariables if variable.causality == 'output']
        if version.startswith('3'):
            slave = FMU3Slave(guid=description.guid, unzipDirectory=str(work), modelIdentifier=identifier, instanceName='check')
            slave.instantiate()
            slave.enterInitializationMode(startTime=0.0)
            slave.exitInitializationMode()
            read = lambda: slave.getFloat64([variable.valueReference for variable in outputs])
            write = lambda reference, value: slave.setFloat64([reference], [value])
        else:
            slave = FMU2Slave(guid=description.guid, unzipDirectory=str(work), modelIdentifier=identifier, instanceName='check')
            slave.instantiate()
            slave.setupExperiment(startTime=0.0)
            slave.enterInitializationMode()
            slave.exitInitializationMode()
            read = lambda: slave.getReal([variable.valueReference for variable in outputs])
            write = lambda reference, value: slave.setReal([reference], [value])
        step = job['step']
        stop = job['stop']
        count = int(round(stop / step))
        changes = job.get('changes', [])

        def run(start_index, end_index, time, record):
            for index in range(start_index, end_index):
                for change in changes:
                    if int(round(change['time'] / step)) == index:
                        write(variables[change['name']].valueReference, change['value'])
                slave.doStep(currentCommunicationPoint=time, communicationStepSize=step)
                time += step
                if record is not None:
                    record['time'].append(time)
                    for variable, value in zip(outputs, read()):
                        record['values'][variable.name].append(value)
            return time

        result = {}
        if job.get('script') is not None:
            reads = []
            time = 0.0
            taken = None
            for entry in job['script']:
                if entry[0] == 'step':
                    slave.doStep(currentCommunicationPoint=time, communicationStepSize=step)
                    time += step
                elif entry[0] == 'get':
                    taken = (slave.getFMUState(), time)
                elif entry[0] == 'set':
                    slave.setFMUState(taken[0])
                    time = taken[1]
                elif entry[0] == 'write':
                    write(variables[entry[1]].valueReference, entry[2])
                else:
                    reads.append(list(read()))
            result = {'reads': reads, 'names': [variable.name for variable in outputs]}
        elif job.get('restoreAt') is None:
            record = {'time': [0.0], 'values': {variable.name: [value] for variable, value in zip(outputs, read())}}
            run(0, count, 0.0, record)
            result = record
        else:
            at = int(round(job['restoreAt'] / step))
            time = run(0, at, 0.0, None)
            state = slave.getFMUState()
            run(at, count, time, None)
            first = list(read())
            slave.setFMUState(state)
            run(at, count, time, None)
            result = {'first': first, 'second': list(read()), 'names': [variable.name for variable in outputs]}
        slave.terminate()
        slave.freeInstance()
        Path(out_path).write_text(json.dumps(result))
    finally:
        shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
