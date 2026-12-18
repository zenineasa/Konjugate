# Copyright © 2026 Zenin Easa Panthakkalakath
# A Modbus device made with pymodbus (not Konjugate's code), serving the check's values over TCP or a serial line (RTU).
import asyncio, os, struct, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pymodbus.datastore import ModbusSequentialDataBlock, ModbusDeviceContext, ModbusServerContext
from pymodbus.server import StartAsyncTcpServer, StartAsyncSerialServer
from pymodbus.framer import FramerType
from modbusValues import holding_words, COILS, reorder

words = holding_words()
holding = [words.get(address, 0) for address in range(40)]
inputs = reorder(struct.pack('>f', 99.75), 'CDAB') + [4321]
# pymodbus's blocks are addressed from 1 (the protocol's address 0 is the block's 1), so each starts at 1 for address 0 to be ours.
device = ModbusDeviceContext(co=ModbusSequentialDataBlock(1, COILS + [0] * 12), di=ModbusSequentialDataBlock(1, [0, 1, 0, 0]),
                             hr=ModbusSequentialDataBlock(1, holding), ir=ModbusSequentialDataBlock(1, inputs + [0] * 8))
context = ModbusServerContext(devices={1: device}, single=False)

async def main():
    if sys.argv[1] == 'tcp':
        await StartAsyncTcpServer(context=context, address=('0.0.0.0', int(sys.argv[2])))
    else:
        await StartAsyncSerialServer(context=context, port=sys.argv[2], framer=FramerType.RTU, baudrate=int(sys.argv[3]), parity=sys.argv[4], bytesize=8, stopbits=1)

asyncio.run(main())
