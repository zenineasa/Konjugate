/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP packages from anywhere read safely (docs/proposals/ssp.md): entity expansion kept cheap, ZIP entry names and sizes checked, sources
// that climb out of the package refused, parameter-binding priority as SSP 2.0.1 says, and a sourceBase="component" file read from the
// component itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseSsd, parseSsv } from '../src/sspModel.mjs';
import { readSspArchive, writeSspArchive, readPackageText, bareSsdPackage } from '../src/sspPackage.mjs';

const ssdOf = (body, head = '') => `<?xml version="1.0"?>${head}<ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" name="S" version="2.0"><ssd:System name="Sys">${body}</ssd:System></ssd:SystemStructureDescription>`;

test('DOCTYPE with nested entities (billion laughs) is refused or cheap', () => {
    let doctype = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa">';
    let prev = 'a';
    for (let i = 0; i < 9; i += 1) { const n = `e${i}`; doctype += `<!ENTITY ${n} "${`&${prev};`.repeat(10)}">`; prev = n; }
    doctype += ']>';
    const start = Date.now();
    let result;
    try { result = parseSsd(ssdOf('', doctype).replace('name="Sys"', `name="&${prev};"`)); } catch (error) { result = error; }
    assert.ok(Date.now() - start < 2000, 'took too long');
    const name = result?.system?.name ?? '';
    assert.ok(name.length < 1e6, `expanded to ${name.length}`);
});

test('DOCTYPE with an external entity is not resolved', () => {
    const text = ssdOf('', '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>').replace('name="Sys"', 'name="&x;"');
    let result;
    try { result = parseSsd(text); } catch (error) { result = error; }
    assert.ok(!String(result?.system?.name ?? '').includes('root:'));
});

test('read() of an Object.prototype name is a missing file, not a function', () => {
    const pkg = readSspArchive(writeSspArchive({ 'SystemStructure.ssd': ssdOf('') }));
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal(pkg.read(name), null, name);
    assert.throws(() => readPackageText(pkg, 'constructor'), (e) => e.code === 'SSP_MISSING_FILE');
});

test('a ZIP whose header understates the size is not expanded past the limit', () => {
    // 600 MB of zeros compressed is ~600 kB; header lies with 10 bytes.
    const big = Buffer.alloc(600 * 1024 * 1024);
    const data = deflateRawSync(big);
    const name = Buffer.from('SystemStructure.ssd');
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(10, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(10, 24); central.writeUInt16LE(name.length, 28);
    const cdOffset = local.length + name.length + data.length;
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdOffset, 16);
    const zip = new Uint8Array(Buffer.concat([local, name, data, central, name, end]));
    let outcome;
    try { outcome = readSspArchive(zip); } catch (error) { outcome = error; }
    const held = outcome?.read ? (outcome.read('SystemStructure.ssd')?.length ?? 0) : 0;
    assert.ok(held <= 10 * 1024 * 1024, `held ${held} bytes`);
});

test('parameter binding: later wins, outer beats inner (system binding over component binding)', async () => {
    const { resolveParameterValues } = await import('../src/sspModel.mjs');
    const ssd = parseSsd(ssdOf(`<ssd:Elements><ssd:Component name="C" source="resources/a.fmu"><ssd:ParameterBindings><ssd:ParameterBinding><ssd:ParameterValues><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Real value="1"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings></ssd:Component></ssd:Elements><ssd:ParameterBindings><ssd:ParameterBinding prefix="C."><ssd:ParameterValues><ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Real value="2"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet></ssd:ParameterValues></ssd:ParameterBinding></ssd:ParameterBindings>`));
    const { values } = resolveParameterValues(ssd.system);
    assert.equal(values.get('C.k').parameter.values[0], '2');
});

test('import asks for a sourceBase="component" file against the component, not the SSD', async () => {
    const { sspProjectDocument } = await import('../src/sspImport.mjs');
    const set = '<ssv:ParameterSet xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="k"><ssv:Real value="1"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>';
    const ssd = parseSsd(ssdOf('<ssd:Elements><ssd:Component name="C" source="resources/a.fmu"><ssd:ParameterBindings><ssd:ParameterBinding source="resources/p.ssv" sourceBase="component"/></ssd:ParameterBindings></ssd:Component></ssd:Elements>'));
    const asked = [];
    sspProjectDocument({ ssd, fmus: new Map(), readText: (...args) => { asked.push(args); return set; } });
    assert.ok(asked.length, 'readText was not called');
    assert.ok(asked.every((args) => args.length > 1 || false), `readText got only the source: ${JSON.stringify(asked)}; sourceBase is dropped`);
});

test('a bare .ssd package read() cannot be asked for a name climbing out', () => {
    const pkg = bareSsdPackage(new Uint8Array([1]), { fileName: 'a.ssd', readFile: (p) => (p === '../x' ? new Uint8Array([9]) : null) });
    assert.throws(() => readPackageText(pkg, '../x'));
    assert.throws(() => readPackageText(pkg, 'a/%2e%2e/%2e%2e/x'));
});
