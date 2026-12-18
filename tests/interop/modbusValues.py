# Copyright © 2026 Zenin Easa Panthakkalakath
# The values Konjugate's interoperability check expects, each encoded here with Python's struct (not Konjugate's decoder), in every
# type and word order a register map names. Shared by the writer (for diagslave) and the pymodbus device.
import struct

def reorder(data, order):
    words = [data[i:i + 2] for i in range(0, len(data), 2)]
    if order == 'ABCD': out = data
    elif order == 'CDAB': out = b''.join(reversed(words))
    elif order == 'BADC': out = b''.join(w[::-1] for w in words)
    elif order == 'DCBA': out = data[::-1]
    return [int.from_bytes(out[i:i + 2], 'big') for i in range(0, len(out), 2)]

# name, address, type, order, value, struct format, extra map columns, expected reading (None: no reading)
ROWS = [
    ('f32abcd', 0, 'float32', 'ABCD', 21.5, '>f', {}, 21.5),
    ('f32cdab', 2, 'float32', 'CDAB', -3.25, '>f', {}, -3.25),
    ('f32badc', 4, 'float32', 'BADC', 1234.5, '>f', {}, 1234.5),
    ('f32dcba', 6, 'float32', 'DCBA', 0.125, '>f', {}, 0.125),
    ('i16', 8, 'int16', '', -1234, '>h', {}, -1234),
    ('u16', 9, 'uint16', '', 65000, '>H', {}, 65000),
    ('i32abcd', 10, 'int32', 'ABCD', -123456, '>i', {}, -123456),
    ('u32cdab', 12, 'uint32', 'CDAB', 3000000000, '>I', {}, 3000000000),
    ('f64abcd', 14, 'float64', 'ABCD', 3.141592653589793, '>d', {}, 3.141592653589793),
    ('i64abcd', 18, 'int64', 'ABCD', -1234567890123, '>q', {}, -1234567890123),
    ('f64dcba', 30, 'float64', 'DCBA', -2.5e-3, '>d', {}, -2.5e-3),
    ('scaled', 22, 'uint16', '', 650, '>H', {'scale': '0.1', 'offset': '-40'}, 25.0),
    ('bit3', 23, 'bit', '', 0b1000, '>H', {'bit': '3'}, 1),
    ('bit2', 23, 'bit', '', 0b1000, '>H', {'bit': '2'}, 0),
    ('invalid', 24, 'uint16', '', 0xFFFF, '>H', {'invalid': '65535'}, None),
]

def holding_words():
    words = {}
    for name, address, kind, order, value, fmt, extra, expected in ROWS:
        data = struct.pack(fmt, value)
        for index, word in enumerate(reorder(data, order or 'ABCD')):
            words[address + index] = word
    return words

COILS = [1, 0, 1, 1]

def map_csv(with_inputs):
    lines = ['name,kind,address,type,order,bit,scale,offset,invalid,counter,unit']
    for name, address, kind, order, value, fmt, extra, expected in ROWS:
        lines.append(','.join([name, 'holding', str(address), kind, order, extra.get('bit', ''), extra.get('scale', ''), extra.get('offset', ''), extra.get('invalid', ''), '', '']))
    lines += ['coil0,coil,0,,,,,,,,', 'coil1,coil,1,,,,,,,,', 'coil3,coil,3,,,,,,,,']
    if with_inputs:
        lines += ['inF32,input,0,float32,CDAB,,,,,,', 'inU16,input,2,uint16,,,,,,,', 'di1,discrete,1,,,,,,,,']
    return '\n'.join(lines) + '\n'

def expected(with_inputs):
    out = {name: value for name, address, kind, order, v, fmt, extra, value in ROWS}
    out.update({'coil0': 1, 'coil1': 0, 'coil3': 1})
    if with_inputs: out.update({'inF32': 99.75, 'inU16': 4321, 'di1': 1})
    return out

if __name__ == '__main__':
    # The maps and the values Konjugate should read, for tests/interop/interopCheck.mjs: diagslave has no input registers or discrete
    # inputs a writer can set, so its map leaves them out.
    import json
    print(json.dumps({'diagslave': {'map': map_csv(False), 'expected': expected(False)}, 'pymodbus': {'map': map_csv(True), 'expected': expected(True)}}))
