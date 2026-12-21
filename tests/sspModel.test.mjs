/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP's files read and written (docs/proposals/ssp.md, stage 0; src/sspModel.mjs, src/sspPackage.mjs), against the fixture corpus in
// tests/fixtures/ssp/: every spec case the hand-written files show, read as the specification says; every refusal by name; parameter
// binding priority and unit conversion; the writer's files valid against the official 2.0.1 and 1.0.1 schemas (checked with
// xmllint); and every SSD of the corpus read, written and read again to the same model.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import test from 'node:test';
import { zipSync } from 'fflate';
import {
    parameterNumber, parseSsb, parseSsd, parseSsm, parseSsv, resolveParameterValues, sspNamespaces, ssp1Problems, unitConversion,
    writeSsb, writeSsd, writeSsm, writeSsv
} from '../src/sspModel.mjs';
import { bareSsdPackage, packagePath, readPackageSsd, readPackageText, readSspArchive, rootSsds, writeSspArchive } from '../src/sspPackage.mjs';
import { fixtures, omSimulatorPackage } from './sspFixtures.mjs';

const cases = join(fixtures, 'cases');
const text = (path) => readFile(join(cases, path), 'utf8');
const ssd = async (path) => parseSsd(await text(path), path);

// ---- xmllint against the official schemas ---------------------------------------------------------------------------------
// The schemas are vendored (tests/fixtures/ssp/schema, BSD-2-Clause, Modelica Association Project "SSP"). xmllint comes with
// libxml2: macOS has it, the Linux CI job installs libxml2-utils. Missing on Linux or macOS is a failure, never a silent pass; on
// Windows, which has no xmllint, the schema checks are skipped and say so.
const xmllint = ['/usr/bin/xmllint', '/opt/homebrew/bin/xmllint', '/usr/local/bin/xmllint'].find((path) => existsSync(path))
    ?? (() => { try { execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return 'xmllint'; } catch { return null; } })();
const schemaSkip = !xmllint && process.platform === 'win32' ? 'xmllint is not available on Windows; the schema checks run on Linux and macOS' : false;
const schemaFiles = { ssd: 'SystemStructureDescription.xsd', ssv: 'SystemStructureParameterValues.xsd', ssm: 'SystemStructureParameterMapping.xsd', ssb: 'SystemStructureSignalDictionary.xsd' };
let scratch;
async function assertValid(content, kind, version, what) {
    assert.ok(xmllint, 'xmllint (libxml2) is needed to check written SSP files against the official schemas; install libxml2-utils.');
    scratch ??= await mkdtemp(join(tmpdir(), 'konjugateSsp-'));
    const path = join(scratch, `checked.${kind}`);
    await writeFile(path, content);
    const schema = join(fixtures, 'schema', version === '1.0' ? '1.0.1' : '2.0.1', schemaFiles[kind]);
    try {
        execFileSync(xmllint, ['--noout', '--schema', schema, path], { stdio: 'pipe' });
    } catch (error) {
        assert.fail(`${what} written as SSP ${version} is not valid against the official schema:\n${error.stderr?.toString() ?? error.message}`);
    }
}
test.after(async () => { if (scratch) await rm(scratch, { recursive: true, force: true }); });

// Every .ssd of the corpus that is meant to be read (not a refusal case), by its path under tests/fixtures/ssp.
async function corpusSsds() {
    const found = [];
    const walk = async (folder) => {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) { if (entry.name !== 'schema' && !entry.name.startsWith('refused')) await walk(path); } else if (entry.name.endsWith('.ssd')) found.push(path);
        }
    };
    await walk(fixtures);
    return found.sort();
}

// ---- Versions and namespaces ----------------------------------------------------------------------------------------------

test('SSP 1.0 and 2.0 are read, in the same namespaces', async () => {
    assert.equal(sspNamespaces.ssd, 'http://ssp-standard.org/SSP1/SystemStructureDescription');
    assert.equal((await ssd('v1Basic/SystemStructure.ssd')).version, '1.0');
    assert.equal((await ssd('v2Kinds/SystemStructure.ssd')).version, '2.0');
    // Another prefix, or a default namespace, is the same SSD.
    const plain = (await text('variants/Fast.ssd')).replaceAll('ssd:', '').replaceAll('ssc:', 'c:').replace('xmlns:ssd=', 'xmlns=').replace('xmlns:ssc=', 'xmlns:c=');
    const read = parseSsd(plain, 'Fast.ssd');
    assert.equal(read.name, 'Fast variant');
    assert.equal(read.system.connectors[0].type.name, 'Float64');
    assert.equal(read.defaultExperiment.stopTime, 1);
});

test('A draft from before 1.0, another version, another root and broken XML are refused by name', async () => {
    const refused = async (path, code, key) => {
        await assert.rejects(async () => parseSsd(await text(path), path), (error) => {
            assert.equal(error.code, code, `${path}: ${error.message}`);
            assert.equal(error.key, key);
            return true;
        });
    };
    await refused('refusedDraft/SystemStructure.ssd', 'SSP_DRAFT', 'ssp.draft');
    await refused('refusedVersion/SystemStructure.ssd', 'SSP_VERSION', 'ssp.unknownVersion');
    await refused('refusedRoot/SystemStructure.ssd', 'SSP_NOT_SSP', 'ssp.wrongRoot');
    await refused('refusedXml/SystemStructure.ssd', 'SSP_NOT_XML', 'ssp.notXml');
    assert.throws(() => parseSsd('<ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" name="x"><ssd:System name="x"/></ssd:SystemStructureDescription>'), { code: 'SSP_VERSION', key: 'ssp.noVersion' });
    assert.throws(() => parseSsd('<ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" version="2.0" name="x"/>'), { key: 'ssp.noSystem' });
    assert.throws(() => parseSsv('<ssd:System xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" name="x"/>'), { code: 'SSP_NOT_SSP' });
});

// ---- What the files say -------------------------------------------------------------------------------------------------

test('SSP 1.0: system connectors, components, connections to the system, units, the default experiment and geometry', async () => {
    const read = await ssd('v1Basic/SystemStructure.ssd');
    assert.equal(read.name, 'Basic system');
    assert.equal(read.generationTool, 'hand-written');
    const system = read.system;
    assert.deepEqual(system.connectors.map((connector) => [connector.name, connector.kind, connector.type.name, connector.type.unit]), [['u', 'input', 'Real', 'm'], ['y', 'output', 'Real', 'mm'], ['rate', 'parameter', 'Real', '1/s']]);
    assert.deepEqual(system.connectors[0].geometry, { x: 0, y: 0.5 });
    const [source, gain] = system.elements;
    assert.equal(source.implementation, 'CoSimulation');
    assert.equal(source.type, undefined, 'a type left out stays left out (the FMU default)');
    assert.equal(gain.type, 'application/x-fmu-sharedlibrary');
    assert.deepEqual(gain.geometry, { x1: 20, y1: -10, x2: 40, y2: 10, rotation: 90 });
    // A connection with no startElement or endElement is to the system's own connector.
    assert.equal(system.connections[1].endElement, undefined);
    assert.equal(system.connections[2].startElement, undefined);
    assert.deepEqual(system.connections[0].geometry, { pointsX: [0, 0], pointsY: [0, 5] });
    assert.equal(system.notes[0].text, 'Decay, then a gain\nin millimetres');
    assert.deepEqual(read.units.find((unit) => unit.name === 'mm').baseUnit, { m: 1, factor: 0.001 });
    assert.deepEqual(read.enumerations.map((item) => item.name), ['Mode']);
    assert.equal(read.defaultExperiment.stopTime, 5);
    // A tool's annotation is kept as the XML it is, and written back.
    assert.equal(read.defaultExperiment.annotations[0].attributes.type, 'com.example.tool');
    assert.match(writeSsd(read), /<ex:Run xmlns:ex="http:\/\/example.com\/tool" solver="fixed" step="0.1">kept as it came<\/ex:Run>/);
});

test('SSP 2.0: every connector kind and type, arrays, clocks and indices', async () => {
    const read = await ssd('v2Kinds/SystemStructure.ssd');
    assert.deepEqual(read.system.connectors.map((connector) => connector.kind),
        ['input', 'output', 'inout', 'parameter', 'calculatedParameter', 'structuralParameter', 'constant', 'local', 'unspecified', 'input']);
    const connectors = read.system.elements[0].connectors;
    const typeOf = (name) => connectors.find((connector) => connector.name === name).type;
    assert.deepEqual(['real', 'f64', 'f32', 'int', 'i8', 'u8', 'i16', 'u16', 'i32', 'u32', 'i64', 'u64', 'bool', 'text', 'mode', 'blob'].map((name) => typeOf(name).name),
        ['Real', 'Float64', 'Float32', 'Integer', 'Int8', 'UInt8', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64', 'Boolean', 'String', 'Enumeration', 'Binary']);
    assert.equal(typeOf('mode').enumeration, 'Mode');
    assert.equal(typeOf('blob').mimeType, 'application/octet-stream');
    assert.equal(typeOf('nothing'), null, 'a connector may give no type');
    assert.deepEqual(connectors.find((connector) => connector.name === 'matrix').dimensions, [{ sizeConnector: 'size' }, { size: 2 }]);
    // A clock reference (ssd:Clock) is not the Clock type (ssc:Clock).
    assert.deepEqual(connectors.find((connector) => connector.name === 'sampled').clocks, ['tick']);
    assert.deepEqual(read.system.connectors.at(-1).type, { name: 'Clock', intervalVariability: 'fixed', intervalDecimal: 0.5 });
    assert.deepEqual(read.system.connectors.at(-1).clocks, []);
    assert.deepEqual(read.system.connections[3].endIndices, [1]);
    assert.equal(read.defaultExperiment.startTime, 1);
    // What keeps it from being written as 1.0, by name.
    const problems = ssp1Problems(read).map((problem) => `${problem.what} ${problem.name}`);
    for (const expected of ['kind Kinds.size', 'kind Kinds.inside', 'type Kinds.tick', 'array Kinds.Everything.vector', 'clock Kinds.Everything.sampled']) assert.ok(problems.includes(expected), `${expected} in ${problems.join(', ')}`);
    assert.throws(() => writeSsd(read, { version: '1.0' }), { code: 'SSP_NEEDS_2' });
});

test('Every kind of component is read as it is written: type, source left out or empty, implementation', async () => {
    const read = await ssd('v2Components/SystemStructure.ssd');
    const byName = new Map(read.system.elements.map((element) => [element.name, element]));
    assert.equal(byName.get('Fmu').type, undefined);
    assert.equal(byName.get('FmuMe').implementation, 'ModelExchange');
    assert.equal(byName.get('FmuSe').implementation, 'ScheduledExecution');
    assert.ok(!('source' in byName.get('Abstract')), 'an abstract component has no source');
    assert.equal(byName.get('EmptySource').source, '', 'source="" is not a source left out');
    assert.equal(byName.get('PackageVariant').source, 'resources/Sub.ssp#Fast.ssd');
    assert.equal(byName.get('Modelica').type, 'text/x-modelica');
    assert.equal(byName.get('Bus').kind, 'signalDictionaryReference');
    assert.equal(byName.get('Bus').dictionary, 'Signals');
    assert.equal(read.system.signalDictionaries[0].inline.entries[0].name, 'speed');
    assert.deepEqual(ssp1Problems(read).filter((problem) => problem.what === 'abstract').map((problem) => problem.name), ['Components.Abstract']);
});

test('Sources: relative paths are followed, absolute ones and ones climbing out are refused, a variant fragment kept apart', () => {
    assert.deepEqual(packagePath('resources/Plant.fmu'), { path: 'resources/Plant.fmu', fragment: null });
    assert.deepEqual(packagePath('./resources/My%20Plant.fmu'), { path: 'resources/My Plant.fmu', fragment: null });
    assert.deepEqual(packagePath('resources/Sub.ssp#Fast.ssd'), { path: 'resources/Sub.ssp', fragment: 'Fast.ssd' });
    assert.deepEqual(packagePath('../Plant.fmu'), { refused: 'climbs' });
    assert.deepEqual(packagePath('file:///opt/Plant.fmu'), { refused: 'absolute' });
    assert.deepEqual(packagePath('https://example.com/Plant.fmu'), { refused: 'absolute' });
    assert.deepEqual(packagePath('/opt/Plant.fmu'), { refused: 'absolute' });
    assert.deepEqual(packagePath(''), { refused: 'empty' });
});

test('Transformations on connections and suppressUnitConversion', async () => {
    const read = await ssd('v2Transformations/SystemStructure.ssd');
    const kinds = read.system.connections.map((connection) => connection.transformation?.kind ?? null);
    assert.deepEqual(kinds, [null, null, null, 'linear', 'boolean', 'integer', 'enumeration', null, null]);
    assert.deepEqual(read.system.connections[3].transformation, { kind: 'linear', factor: 2, offset: -1 });
    assert.deepEqual(read.system.connections[4].transformation.entries, [{ source: true, target: false }, { source: false, target: true }]);
    assert.equal(read.system.connections[2].suppressUnitConversion, true);
});

test('Unit conversions come from the units\' SI exponents, factors and offsets', async () => {
    const units = (await ssd('v2Transformations/SystemStructure.ssd')).units;
    assert.deepEqual(unitConversion('m', 'mm', units), { factor: 1000, offset: 0 });
    assert.deepEqual(unitConversion('mm', 'm', units), { factor: 0.001, offset: 0 });
    assert.deepEqual(unitConversion('degC', 'K', units), { factor: 1, offset: 273.15 });
    assert.equal(unitConversion('m', 'K', units), null, 'different quantities do not convert');
    assert.equal(unitConversion('m', 'furlong', units), null, 'an undefined unit does not convert');
});

test('Parameter bindings: a later binding wins at one level, the system over its components; prefixes, mappings and transformations', async () => {
    const read = await ssd('v2Bindings/SystemStructure.ssd');
    const texts = new Map();
    for (const name of ['Second.ssv', 'System.ssv', 'Prefixed.ssv', 'Mapping.ssm']) texts.set(`resources/${name}`, await text(`v2Bindings/resources/${name}`));
    const resolved = resolveParameterValues(read.system, {
        readFile: (source, { base }) => {
            if (base === 'component') throw Object.assign(new Error('a file inside the FMU'), { key: 'ssp.missingFile' });
            if (!texts.has(source)) throw new Error(`no ${source}`);
            return texts.get(source);
        }
    });
    const value = (name) => parameterNumber(resolved.values.get(name)).value;
    assert.equal(value('P.k'), 3, 'the system\'s binding wins over both of the component\'s');
    assert.equal(value('P.own'), 4);
    assert.equal(value('P.gain'), 11, 'mapped from Plant_gain through 2·5 + 1');
    assert.equal(value('Q.k'), 6, 'mapped from Plant_Q_k');
    assert.ok(!resolved.values.has('unmapped') && !resolved.values.has('Plant_unmapped'), 'with a mapping, only mapped values are applied');
    assert.equal(value('speed'), 36);
    assert.equal(resolved.values.get('speed').parameter.unit, 'km/h');
    assert.equal(value('Q.on'), 1);
    assert.equal(value('Q.count'), 7);
    assert.deepEqual(parameterNumber(resolved.values.get('Q.label')), { reason: 'type', type: 'String' });
    assert.deepEqual(parameterNumber(resolved.values.get('Q.mode')), { reason: 'enumerationUnknown', detail: 'on' });
    assert.deepEqual(parameterNumber(resolved.values.get('Q.mode'), { targetEnumeration: 'Mode', enumerations: read.enumerations }), { value: 1 });
    assert.deepEqual(parameterNumber(resolved.values.get('Q.vector')), { reason: 'array' });
    assert.ok(resolved.values.has('Nobody.k'), 'a value naming nothing is still listed (the import reports it)');
    assert.deepEqual(resolved.problems.map((problem) => problem.origin), ['resources/InsideFmu.ssv'], 'a file that cannot be read is a problem, by name');
    const km = read.units.find((unit) => unit.name === 'km/h');
    assert.ok(Math.abs(unitConversion('km/h', 'm/s', [km, { name: 'm/s', baseUnit: { m: 1, s: -1 } }]).factor - 1 / 3.6) < 1e-15);
});

test('Parameter sets, mappings and signal dictionaries are read', async () => {
    const set = parseSsv(await text('v1Basic/resources/Basic.ssv'));
    assert.equal(set.version, '1.0');
    assert.deepEqual(set.parameters.map((parameter) => [parameter.name, parameter.type, parameter.values[0]]),
        [['rate', 'Real', '0.5'], ['Gain.Int32_input', 'Integer', '3'], ['Gain.Boolean_input', 'Boolean', 'true'], ['Gain.String_input', 'String', 'a word']]);
    const mapping = parseSsm(await text('v2Bindings/resources/Mapping.ssm'));
    assert.deepEqual(mapping.entries.map((entry) => [entry.source, entry.target, entry.transformation?.kind ?? null]), [['Plant_gain', 'P.gain', 'linear'], ['Plant_Q_k', 'Q.k', null]]);
    const dictionary = parseSsb(await text('v2SignalDictionaries/resources/Bus.ssb'));
    assert.deepEqual(dictionary.entries.map((entry) => [entry.name, entry.type.name]), [['speed', 'Float64'], ['gear', 'Int32']]);
});

// ---- Packages -------------------------------------------------------------------------------------------------------------

test('A package: SystemStructure.ssd first and the variants after it; files by relative source; unsafe and broken packages refused', async () => {
    assert.deepEqual(rootSsds(['resources/Sub.ssd', 'Zeta.ssd', 'SystemStructure.ssd', 'Fast.ssd', 'readme.txt']), ['SystemStructure.ssd', 'Fast.ssd', 'Zeta.ssd']);
    const archive = writeSspArchive({ 'SystemStructure.ssd': await text('variants/SystemStructure.ssd'), 'Fast.ssd': await text('variants/Fast.ssd'), 'resources/a.ssv': await text('v2Bindings/resources/Second.ssv') });
    const pkg = readSspArchive(archive, { fileName: 'variants.ssp' });
    assert.deepEqual(pkg.ssds, ['SystemStructure.ssd', 'Fast.ssd']);
    assert.equal(readPackageSsd(pkg, 'Fast.ssd').name, 'Fast variant');
    assert.match(readPackageText(pkg, 'resources/a.ssv'), /ParameterSet/);
    assert.throws(() => readPackageText(pkg, '../a.ssv'), { code: 'SSP_UNSAFE_PATH', key: 'ssp.sourceClimbs' });
    assert.throws(() => readPackageText(pkg, 'file:///a.ssv'), { key: 'ssp.sourceAbsolute' });
    assert.throws(() => readPackageText(pkg, 'resources/none.ssv'), { code: 'SSP_MISSING_FILE' });
    // The same files give the same bytes.
    assert.deepEqual(writeSspArchive({ 'Fast.ssd': 'b', 'SystemStructure.ssd': 'a' }), writeSspArchive({ 'SystemStructure.ssd': 'a', 'Fast.ssd': 'b' }));
    assert.throws(() => readSspArchive(zipSync({ 'Fast.ssd': new TextEncoder().encode('x') })), { key: 'ssp.noSystemStructure' });
    assert.throws(() => readSspArchive(zipSync({ 'SystemStructure.ssd': new Uint8Array(1), '../evil.txt': new Uint8Array(1) })), { code: 'SSP_UNSAFE_PATH' });
    assert.throws(() => readSspArchive(new TextEncoder().encode('not a zip')), { code: 'SSP_NOT_ZIP' });
    // A bare .ssd reads the files beside it.
    const bare = bareSsdPackage(new TextEncoder().encode(await text('v1Basic/SystemStructure.ssd')), { fileName: 'Basic.ssd', readFile: (path) => (path === 'resources/Basic.ssv' ? new TextEncoder().encode('ok') : null) });
    assert.equal(readPackageSsd(bare).name, 'Basic system');
    assert.equal(readPackageText(bare, 'resources/Basic.ssv'), 'ok');
});

test('OMSimulator\'s packages are put back together from the tutorial FMUs, entry for entry', async () => {
    for (const name of ['TwoFmus', 'Nested']) {
        const { bytes, entries } = await omSimulatorPackage(name);
        const pkg = readSspArchive(bytes, { fileName: `${name}.ssp` });
        assert.deepEqual([...pkg.names].filter((entry) => !entry.endsWith('/')).sort(), [...entries].sort());
        assert.equal(readPackageSsd(pkg).version, '2.0', 'OMSimulator 3.0 writes SSP 2.0');
    }
});

// ---- Written, valid and read back ---------------------------------------------------------------------------------------

test('Every SSD of the corpus: the original is valid, and written as 2.0 (and 1.0 where it fits) it is valid and reads back the same', { skip: schemaSkip }, async () => {
    const paths = await corpusSsds();
    assert.ok(paths.length >= 12, `the corpus has ${paths.length} SSDs`);
    for (const path of paths) {
        const what = relative(fixtures, path);
        const original = await readFile(path, 'utf8');
        const read = parseSsd(original, what);
        await assertValid(original, 'ssd', read.version, `${what} as it is`);
        const again = parseSsd(writeSsd(read), what);
        assert.deepEqual(again, read, `${what} read, written and read again`);
        await assertValid(writeSsd(read, { version: '2.0' }), 'ssd', '2.0', what);
        if (!ssp1Problems(read).length) {
            const asOne = writeSsd(read, { version: '1.0' });
            await assertValid(asOne, 'ssd', '1.0', what);
            assert.equal(parseSsd(asOne).version, '1.0');
        }
    }
});

test('SSP 2.0 is written by default, and 1.0 on request with its own type names', { skip: schemaSkip }, async () => {
    const read = await ssd('v1Basic/SystemStructure.ssd');
    const { version, ...rest } = read;
    assert.equal(version, '1.0');
    assert.match(writeSsd(rest), /version="2.0"/);
    const two = parseSsd(writeSsd({ ...read, version: '2.0' }));
    // SSP 2.0's Float64 written as 1.0 is 1.0's Real.
    two.system.connectors[0].type = { name: 'Float64', unit: 'm' };
    const one = writeSsd(two, { version: '1.0' });
    assert.match(one, /<ssc:Real unit="m"\/>/);
    await assertValid(one, 'ssd', '1.0', 'Float64 written as 1.0');
    // 1.0's types, as its schema has them, read with FMI 2.0's sizes: Float64 is Real and Int32 Integer exactly; Float32 and every
    // other integer size need 2.0, whoever wrote the connector (a kept one or an FMU's).
    for (const [type, fits] of [['Float64', true], ['Int32', true], ['Boolean', true], ['String', true], ['Float32', false], ['Int8', false], ['UInt8', false], ['Int16', false], ['UInt16', false], ['UInt32', false], ['Int64', false], ['UInt64', false]]) {
        const typed = structuredClone(two);
        typed.system.connectors[0].type = { name: type };
        assert.equal(!ssp1Problems(typed).some((problem) => problem.what === 'type'), fits, `${type} ${fits ? 'fits' : 'does not fit'} SSP 1.0`);
        if (fits) await assertValid(writeSsd(typed, { version: '1.0' }), 'ssd', '1.0', `${type} written as 1.0`);
    }
});

test('Parameter sets, mappings and signal dictionaries: valid as they are, written valid, read back the same', { skip: schemaSkip }, async () => {
    const files = [
        ['ssv', 'v1Basic/resources/Basic.ssv', parseSsv, writeSsv], ['ssv', 'v2Bindings/resources/Prefixed.ssv', parseSsv, writeSsv],
        ['ssv', 'v2Bindings/resources/System.ssv', parseSsv, writeSsv], ['ssm', 'v2Bindings/resources/Mapping.ssm', parseSsm, writeSsm],
        ['ssb', 'v2SignalDictionaries/resources/Bus.ssb', parseSsb, writeSsb]
    ];
    for (const [kind, path, parse, write] of files) {
        const original = await text(path);
        const read = parse(original, path);
        await assertValid(original, kind, read.version, `${path} as it is`);
        await assertValid(write(read), kind, read.version, path);
        assert.deepEqual(parse(write(read)), read, `${path} read, written and read again`);
        await assertValid(write(read, { version: '2.0' }), kind, '2.0', `${path} as 2.0`);
    }
    const omsSet = await readFile(join(fixtures, 'omsimulator', 'TwoFmus', 'resources', 'TwoFmus.ssv'), 'utf8');
    await assertValid(writeSsv(parseSsv(omsSet)), 'ssv', '2.0', 'OMSimulator\'s parameter set');
});

test('resolveParameterValues: referencing component bindings win over referenced system bindings, and outer wins over both', () => {
    const ssv = (name, value) => `<ssv:ParameterSet version="2.0" name="p"><ssv:Parameters><ssv:Parameter name="${name}"><ssv:Float64 value="${value}"/></ssv:Parameter></ssv:Parameters></ssv:ParameterSet>`;
    const refSsd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Ref">
      <ssd:System name="Ref">
        <ssd:ParameterBindings>
          <ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.a', 2)}</ssd:ParameterValues></ssd:ParameterBinding>
          <ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.b', 2)}</ssd:ParameterValues></ssd:ParameterBinding>
          <ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.c', 2)}</ssd:ParameterValues></ssd:ParameterBinding>
        </ssd:ParameterBindings>
        <ssd:Elements>
          <ssd:Component name="P" source="resources/P.fmu">
            <ssd:ParameterBindings>
              <ssd:ParameterBinding><ssd:ParameterValues>${ssv('a', 1)}</ssd:ParameterValues></ssd:ParameterBinding>
              <ssd:ParameterBinding><ssd:ParameterValues>${ssv('b', 1)}</ssd:ParameterValues></ssd:ParameterBinding>
              <ssd:ParameterBinding><ssd:ParameterValues>${ssv('c', 1)}</ssd:ParameterValues></ssd:ParameterBinding>
            </ssd:ParameterBindings>
          </ssd:Component>
        </ssd:Elements>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const outerSsd = parseSsd(`<?xml version="1.0"?><ssd:SystemStructureDescription xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Outer">
      <ssd:System name="Outer">
        <ssd:ParameterBindings>
          <ssd:ParameterBinding><ssd:ParameterValues>${ssv('Sub.P.c', 4)}</ssd:ParameterValues></ssd:ParameterBinding>
        </ssd:ParameterBindings>
        <ssd:Elements>
          <ssd:Component name="Sub" type="application/x-ssp-package" source="resources/Sub.ssp">
            <ssd:ParameterBindings>
              <ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.b', 3)}</ssd:ParameterValues></ssd:ParameterBinding>
              <ssd:ParameterBinding><ssd:ParameterValues>${ssv('P.c', 3)}</ssd:ParameterValues></ssd:ParameterBinding>
            </ssd:ParameterBindings>
          </ssd:Component>
        </ssd:Elements>
      </ssd:System>
    </ssd:SystemStructureDescription>`);
    const resolved = resolveParameterValues(outerSsd.system, {
        resolveSystem: (component) => (component.name === 'Sub' ? { system: refSsd.system } : null)
    });
    assert.equal(resolved.values.get('Sub.P.a').parameter.values[0], '2', 'referenced system beats inner component');
    assert.equal(resolved.values.get('Sub.P.b').parameter.values[0], '3', 'referencing component beats referenced system');
    assert.equal(resolved.values.get('Sub.P.c').parameter.values[0], '4', 'outer system beats referencing component');
});

test('Stage 3 SSD elements (abstract, Modelica, signal dictionaries, 64-bit enumerations) round-trip and validate against 2.0.1 XSD', { skip: schemaSkip }, async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ssd:SystemStructureDescription xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssd="http://ssp-standard.org/SSP1/SystemStructureDescription" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" xmlns:ssm="http://ssp-standard.org/SSP1/SystemStructureParameterMapping" xmlns:ssb="http://ssp-standard.org/SSP1/SystemStructureSignalDictionary" version="2.0" name="Stage3">
  <ssd:System name="Stage3">
    <ssd:Elements>
      <ssd:Component name="Abstract">
        <ssd:Connectors>
          <ssd:Connector name="mode" kind="input"><ssc:Enumeration name="Mode"/></ssd:Connector>
          <ssd:Connector name="y" kind="output"><ssc:Float64 unit="m"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:Component name="Mod" type="text/x-modelica" source="Modelica.Blocks.Math.Gain">
        <ssd:Connectors>
          <ssd:Connector name="u" kind="input"><ssc:Float64/></ssd:Connector>
          <ssd:Connector name="y" kind="output"><ssc:Float64/></ssd:Connector>
        </ssd:Connectors>
      </ssd:Component>
      <ssd:SignalDictionaryReference name="BusRef" dictionary="Bus">
        <ssd:Connectors>
          <ssd:Connector name="speed" kind="inout"><ssc:Float64 unit="m/s"/></ssd:Connector>
        </ssd:Connectors>
      </ssd:SignalDictionaryReference>
    </ssd:Elements>
    <ssd:Connections>
      <ssd:Connection startElement="Abstract" startConnector="y" endElement="Mod" endConnector="u"/>
    </ssd:Connections>
    <ssd:SignalDictionaries>
      <ssd:SignalDictionary name="Bus">
        <ssb:SignalDictionary version="2.0">
          <ssb:DictionaryEntry name="speed"><ssc:Float64 unit="m/s"/></ssb:DictionaryEntry>
        </ssb:SignalDictionary>
      </ssd:SignalDictionary>
    </ssd:SignalDictionaries>
  </ssd:System>
  <ssd:Enumerations>
    <ssc:Enumeration name="Mode">
      <ssc:Item name="Off" value="0"/>
      <ssc:Item name="Big" value="9007199254740993"/>
    </ssc:Enumeration>
  </ssd:Enumerations>
</ssd:SystemStructureDescription>`;
    const parsed = parseSsd(xml, 'Stage3.ssd');
    assert.equal(parsed.enumerations[0].items[1].value, '9007199254740993', '64-bit integer preserved as exact string');
    const written = writeSsd(parsed, { version: '2.0' });
    await assertValid(written, 'ssd', '2.0', 'Stage 3 SSD');
    const reparsed = parseSsd(written, 'Stage3.ssd');
    assert.deepEqual(reparsed, parsed, 'read -> write -> read produces identical model');

    // Enumeration parameter & EnumerationMappingTransformation by item name.
    const ssv = parseSsv(`<?xml version="1.0" encoding="UTF-8"?>
<ssv:ParameterSet xmlns:ssc="http://ssp-standard.org/SSP1/SystemStructureCommon" xmlns:ssv="http://ssp-standard.org/SSP1/SystemStructureParameterValues" version="2.0" name="Enums">
  <ssv:Parameters>
    <ssv:Parameter name="mode"><ssv:Enumeration value="Run" name="SrcMode"/></ssv:Parameter>
  </ssv:Parameters>
  <ssv:Enumerations>
    <ssc:Enumeration name="SrcMode"><ssc:Item name="Idle" value="0"/><ssc:Item name="Run" value="1"/></ssc:Enumeration>
    <ssc:Enumeration name="DstMode"><ssc:Item name="Stopped" value="10"/><ssc:Item name="Active" value="20"/></ssc:Enumeration>
  </ssv:Enumerations>
</ssv:ParameterSet>`);
    await assertValid(writeSsv(ssv, { version: '2.0' }), 'ssv', '2.0', 'Enum SSV');
    assert.deepEqual(parameterNumber({ parameter: ssv.parameters[0], enumerations: ssv.enumerations }), { value: 1 });
    assert.deepEqual(parameterNumber({
        parameter: ssv.parameters[0],
        enumerations: ssv.enumerations,
        transformation: { kind: 'enumeration', entries: [{ source: 'Idle', target: 'Stopped' }, { source: 'Run', target: 'Active' }] }
    }, { targetEnumeration: 'DstMode' }), { value: 20 });
    assert.deepEqual(parameterNumber({
        parameter: { type: 'Enumeration', enumeration: 'Mode', values: ['Big'] },
        enumerations: parsed.enumerations
    }), { reason: 'enumerationRange', detail: 'Mode.Big = 9007199254740993' });
    // Enumeration parameter with EnumerationMappingTransformation and no matching MapEntry is refused (never falls back to unmapped value).
    assert.deepEqual(parameterNumber({
        parameter: { type: 'Enumeration', enumeration: 'SrcMode', values: ['Run'] },
        enumerations: ssv.enumerations,
        transformation: { kind: 'enumeration', entries: [{ source: 'Idle', target: 'Stopped' }] }
    }, { targetEnumeration: 'DstMode' }), { reason: 'enumerationUnknown', detail: 'SrcMode.Run' });
});
