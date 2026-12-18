# Copyright © 2026 Zenin Easa Panthakkalakath
# A BACnet device made with BACpypes3 (not Konjugate's code): an air handler's few points, one changing, one faulted, one out of service.
import asyncio, math
from bacpypes3.argparse import SimpleArgumentParser
from bacpypes3.app import Application
from bacpypes3.local.analog import AnalogInputObject, AnalogValueObject
from bacpypes3.local.binary import BinaryInputObject

async def main():
    args = SimpleArgumentParser().parse_args()
    app = Application.from_args(args)
    supply = AnalogInputObject(objectIdentifier=('analogInput', 1), objectName='Supply air temperature', presentValue=18.0, units='degreesCelsius', statusFlags=[0, 0, 0, 0], eventState='normal', outOfService=False, covIncrement=0.1)
    ret = AnalogInputObject(objectIdentifier=('analogInput', 2), objectName='Return air temperature', presentValue=24.5, units='degreesCelsius', statusFlags=[0, 1, 0, 0], eventState='normal', outOfService=False, reliability='noSensor')
    valve = AnalogValueObject(objectIdentifier=('analogValue', 3), objectName='Cooling valve position', presentValue=35.0, units='percent', statusFlags=[0, 0, 0, 1], eventState='normal', outOfService=True)
    fan = BinaryInputObject(objectIdentifier=('binaryInput', 4), objectName='Supply fan status', presentValue='active', statusFlags=[0, 0, 0, 0], eventState='normal', outOfService=False, polarity='normal')
    for obj in (supply, ret, valve, fan):
        app.add_object(obj)
    step = 0
    counted = None
    while True:
        await asyncio.sleep(0.5)
        step += 1
        # What the device holds: its change-of-value subscriptions, said whenever their number changes.
        count = sum(len(detection.cov_subscriptions) for detection in app._cov_detections.values())
        if count != counted:
            print('subscriptions', count, flush=True)
            counted = count
        supply.presentValue = round(18.0 + 2.0 * math.sin(step / 10), 3)

asyncio.run(main())
