# Builds the OMSimulator fixtures and runs them, writing reference CSVs.
import os, shutil
from OMSimulator import SSP, CRef, SSV, Connector, Causality, SignalType
from OMSimulator.connector import Connector
R='/Users/mac/Desktop/konjugate/examples/tutorialFmus/'
STEP=0.1

def run(path, csv, stop):
    m = SSP(path, temp_dir='./tmp')
    inst = m.instantiate()
    inst.setResultFile(csv)
    inst.setFixedStepSize(STEP)
    inst.setStopTime(stop)
    inst.setLoggingInterval(STEP)
    inst.removeSignalsFromResults(".*Binary.*")
    inst.removeSignalsFromResults(".*String.*")
    inst.initialize()
    inst.simulate()
    inst.terminate()
    inst.delete()

# 1. Two FMUs connected, a parameter set, a system parameter and output.
m = SSP(temp_dir='./tmp', model_name='TwoFmus')
m.addResource(R+'Dahlquist.fmu', new_name='resources/Dahlquist.fmu')
m.addResource(R+'Feedthrough.fmu', new_name='resources/Feedthrough.fmu')
m.addComponent(CRef('TwoFmus', 'Source'), 'resources/Dahlquist.fmu')
m.addComponent(CRef('TwoFmus', 'Pass'), 'resources/Feedthrough.fmu')
y = Connector('y', Causality.output, SignalType.Float64)
m.addConnector(CRef('TwoFmus'), y)
m.addConnection(CRef('TwoFmus', 'Source', 'x'), CRef('TwoFmus', 'Pass', 'Float64_continuous_input'))
m.addConnection(CRef('TwoFmus', 'Pass', 'Float64_continuous_output'), CRef('TwoFmus', 'y'))
ssv = SSV()
ssv.setValue('Source.k', 0.5)
ssv.setValue('Pass.Float64_fixed_parameter', 3.0)
ssv.export('TwoFmus.ssv')
m.addResource('TwoFmus.ssv', new_name='resources/TwoFmus.ssv')
m.addSSVReference(CRef('TwoFmus'), 'resources/TwoFmus.ssv')
m.activeVariant.stopTime = 3.0
m.export('omsTwoFmus.ssp')
run('omsTwoFmus.ssp', 'omsTwoFmus.csv', 3.0)

# 2. A nested system and a unit conversion.
m = SSP(temp_dir='./tmp', model_name='Nested')
m.addResource(R+'Dahlquist.fmu', new_name='resources/Dahlquist.fmu')
m.addResource(R+'Feedthrough.fmu', new_name='resources/Feedthrough.fmu')
m.addComponent(CRef('Nested', 'Source'), 'resources/Dahlquist.fmu')
m.addSystem(CRef('Nested', 'Sub'))
m.addComponent(CRef('Nested', 'Sub', 'Pass'), 'resources/Feedthrough.fmu')
u = Connector('u', Causality.input, SignalType.Float64); u.setUnit('mm')
m.addConnector(CRef('Nested', 'Sub'), u)
o = Connector('y', Causality.output, SignalType.Float64); o.setUnit('mm')
m.addConnector(CRef('Nested', 'Sub'), o)
y = Connector('y', Causality.output, SignalType.Float64); y.setUnit('mm')
m.addConnector(CRef('Nested'), y)
xs = m.getConnector(CRef('Nested', 'Source', 'x')); xs.setUnit('m')
m.addConnection(CRef('Nested', 'Source', 'x'), CRef('Nested', 'Sub', 'u'))
m.addConnection(CRef('Nested', 'Sub', 'u'), CRef('Nested', 'Sub', 'Pass', 'Float64_continuous_input'))
m.addConnection(CRef('Nested', 'Sub', 'Pass', 'Float64_continuous_output'), CRef('Nested', 'Sub', 'y'))
m.addConnection(CRef('Nested', 'Sub', 'y'), CRef('Nested', 'y'))
m.setValue(CRef('Nested', 'Source', 'k'), 2.0)
from OMSimulator.unit import Unit
m.activeVariant.unitDefinitions.append(Unit('m', {'m': '1'}))
m.activeVariant.unitDefinitions.append(Unit('mm', {'m': '1', 'factor': '0.001'}))
m.activeVariant.stopTime = 2.0
m.export('omsNested.ssp')
run('omsNested.ssp', 'omsNested.csv', 2.0)
