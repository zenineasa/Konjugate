# Copyright © 2026 Zenin Easa Panthakkalakath
# The writer over a serial line (RTU), for diagslave on the other end of a virtual serial pair.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pymodbus.client import ModbusSerialClient
from modbusValues import holding_words, COILS
client = ModbusSerialClient(sys.argv[1], baudrate=19200, parity='N', bytesize=8, stopbits=1, timeout=2)
assert client.connect()
words = holding_words()
for address in sorted(words):
    result = client.write_register(address, words[address], device_id=1)
    assert not result.isError(), (address, result)
assert not client.write_coils(0, [bool(c) for c in COILS], device_id=1).isError()
client.close()
print('wrote', len(words), 'holding registers and', len(COILS), 'coils over RTU')
