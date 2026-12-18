# Copyright © 2026 Zenin Easa Panthakkalakath
# Writes the check's values into diagslave (which starts with every register at 0), as an operator would; Konjugate only reads.
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pymodbus.client import ModbusTcpClient
from modbusValues import holding_words, COILS
client = ModbusTcpClient('127.0.0.1', port=int(sys.argv[1]))
client.connect()
words = holding_words()
for address in sorted(words):
    result = client.write_register(address, words[address], device_id=1)
    assert not result.isError(), (address, result)
result = client.write_coils(0, [bool(c) for c in COILS], device_id=1)
assert not result.isError(), result
print('wrote', len(words), 'holding registers and', len(COILS), 'coils')
