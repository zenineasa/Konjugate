/* Copyright © 2026 Zenin Easa Panthakkalakath */

// SSP's XML files read into a plain model and written back (docs/proposals/ssp.md, stage 0): the system structure description
// (.ssd), parameter values (.ssv), parameter mappings (.ssm) and signal dictionaries (.ssb) of SSP 1.0 and 2.0 (2.0.1 the
// current specification, https://ssp-standard.org/docs/2.0.1/). No DOM and no Node: the ZIP and the files beside a bare .ssd are
// src/sspPackage.mjs's, what the model becomes in a project src/sspImport.mjs's.
//
// Versions and namespaces. Every file says `version="1.0"` or `version="2.0"` (a patch release such as 2.0.1 has no version of its
// own in the file), and both are read. The namespaces are the same in both: the official schemas of release 1.0.1 and of 2.0.1
// (github.com/modelica/ssp-standard, tags v1.0.1 and v2.0.1, schema/) declare the target namespaces
// http://ssp-standard.org/SSP1/SystemStructureCommon (ssc), …/SystemStructureDescription (ssd), …/SystemStructureParameterValues
// (ssv), …/SystemStructureParameterMapping (ssm) and …/SystemStructureSignalDictionary (ssb), checked when this was written
// (21 December 2026; the schemas are vendored in tests/fixtures/ssp/schema/). A file in any other namespace, or saying another
// version, is a draft from before 1.0 (http://www.pmsf.net/xsd/SystemStructureDescriptionDraft, version "Draft20170606", as
// FMPy's wiki still shows) or not SSP at all, and is refused by name rather than guessed at.
//
// The model keeps what a file says and no more: an attribute left out is left out (a component's `type` absent is the FMU default,
// and `source` absent, an abstract component, is not `source=""`), so a file read, written and read again gives the same model
// (tests/sspModel.test.mjs). Annotations, metadata and signatures are kept as the XML they are (generic element trees) and written
// back as they came. Values in parameter sets are kept as the text of each item; numbers in geometry, units and transformations as
// numbers.

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { LocalizedError } from './i18n.mjs';

export const sspNamespaces = Object.freeze({
    ssc: 'http://ssp-standard.org/SSP1/SystemStructureCommon',
    ssd: 'http://ssp-standard.org/SSP1/SystemStructureDescription',
    ssv: 'http://ssp-standard.org/SSP1/SystemStructureParameterValues',
    ssm: 'http://ssp-standard.org/SSP1/SystemStructureParameterMapping',
    ssb: 'http://ssp-standard.org/SSP1/SystemStructureSignalDictionary'
});
export const sspVersions = Object.freeze(['1.0', '2.0']);
// What a component's `type` says when it says nothing, and the types SSP defines (5.4).
export const fmuComponentType = 'application/x-fmu-sharedlibrary';
export const ssdComponentType = 'application/x-ssp-definition';
export const sspComponentType = 'application/x-ssp-package';
export const modelicaComponentType = 'text/x-modelica';

// Said in the person's language wherever it is shown (src/i18n.mjs LocalizedError), with a code naming the kind of problem.
export class SspError extends LocalizedError {
    constructor(key, values = {}, code = 'SSP_INVALID') {
        super(key, values);
        this.name = 'SspError';
        this.code = code;
    }
}

// ---- A generic XML tree, namespaces resolved ------------------------------------------------------------------------------
// fast-xml-parser keeps prefixes as written ("ssd:System"); a tool may use any prefix, or a default namespace, so each element's
// namespace is worked out from the xmlns declarations in scope. A node is { uri, name, prefix, attributes, children, text }:
// `attributes` the unprefixed ones by name (xmlns declarations and prefixed attributes such as xml:lang kept apart in `other`),
// `children` the child elements in order, `text` the element's own text.
const parser = new XMLParser({
    preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: false, parseTagValue: false,
    trimValues: false, processEntities: true, htmlEntities: true, ignoreDeclaration: true, ignorePiTags: true
});

function treeOf(entry, scope) {
    const tag = Object.keys(entry).find((key) => key !== ':@');
    const rawAttributes = entry[':@'] ?? {};
    const own = { ...scope };
    const attributes = {};
    const other = {};
    for (const [name, value] of Object.entries(rawAttributes)) {
        if (name === 'xmlns') own[''] = value;
        else if (name.startsWith('xmlns:')) own[name.slice(6)] = value;
        if (name.includes(':') || name === 'xmlns') other[name] = value;
        else attributes[name] = value;
    }
    const colon = tag.indexOf(':');
    const prefix = colon >= 0 ? tag.slice(0, colon) : '';
    const node = { uri: own[prefix] ?? null, name: colon >= 0 ? tag.slice(colon + 1) : tag, prefix, attributes, other, children: [], text: '' };
    for (const child of entry[tag] ?? []) {
        if ('#text' in child) node.text += child['#text'];
        else node.children.push(treeOf(child, own));
    }
    return node;
}

// The root element of `text` as a generic tree; refuses text that is not well-formed XML, naming the file.
export function parseXmlTree(text, fileName = '') {
    const source = typeof text === 'string' ? text : new TextDecoder().decode(text);
    const validation = XMLValidator.validate(source);
    if (validation !== true) throw new SspError('ssp.notXml', { file: fileName, reason: validation.err.msg }, 'SSP_NOT_XML');
    const roots = parser.parse(source).filter((entry) => !('#text' in entry));
    if (roots.length !== 1) throw new SspError('ssp.notOneRoot', { file: fileName }, 'SSP_NOT_XML');
    return treeOf(roots[0], { xml: 'http://www.w3.org/XML/1998/namespace' });
}

const childrenNamed = (node, name) => (node?.children ?? []).filter((child) => child.name === name);
const childNamed = (node, name) => childrenNamed(node, name)[0] ?? null;

// A copy of a generic tree without its parse-only fields, kept in the model as a raw element (an annotation, metadata).
function rawElement(node) {
    return {
        uri: node.uri, name: node.name, prefix: node.prefix, attributes: { ...node.attributes },
        ...(Object.keys(node.other).some((name) => !name.startsWith('xmlns')) ? { other: Object.fromEntries(Object.entries(node.other).filter(([name]) => !name.startsWith('xmlns'))) } : {}),
        children: node.children.map(rawElement), ...(node.text.trim() ? { text: node.text } : {})
    };
}

// ---- Attribute readers ----------------------------------------------------------------------------------------------------
function numberOf(text, what) {
    if (text === undefined) return undefined;
    const trimmed = String(text).trim();
    const value = trimmed === 'INF' ? Infinity : trimmed === '-INF' ? -Infinity : Number(trimmed);
    if (trimmed === '' || (Number.isNaN(value) && trimmed !== 'NaN')) throw new SspError('ssp.notNumber', { what, text: trimmed }, 'SSP_INVALID');
    return value;
}
function integerOf(text, what) {
    const value = numberOf(text, what);
    if (value !== undefined && !Number.isInteger(value)) throw new SspError('ssp.notNumber', { what, text: String(text).trim() }, 'SSP_INVALID');
    return value;
}
function booleanOf(text, what) {
    if (text === undefined) return undefined;
    const trimmed = String(text).trim();
    if (trimmed === 'true' || trimmed === '1') return true;
    if (trimmed === 'false' || trimmed === '0') return false;
    throw new SspError('ssp.notBoolean', { what, text: trimmed }, 'SSP_INVALID');
}
const listOf = (text) => (text === undefined ? undefined : String(text).trim().split(/\s+/).filter(Boolean));
// An object with only the entries whose value is not undefined.
const defined = (entries) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));
const baseAttributes = (node) => defined({ id: node.attributes.id, description: node.attributes.description });
const topLevelAttributes = (node) => defined({
    author: node.attributes.author, fileversion: node.attributes.fileversion, copyright: node.attributes.copyright,
    license: node.attributes.license, generationTool: node.attributes.generationTool, generationDateAndTime: node.attributes.generationDateAndTime
});
const annotationsOf = (node) => childrenNamed(childNamed(node, 'Annotations'), 'Annotation').map(rawElement);
const metaDataOf = (node) => childrenNamed(node, 'MetaData').map(rawElement);
const signaturesOf = (node) => childrenNamed(node, 'Signature').map(rawElement);

// ---- Versions -------------------------------------------------------------------------------------------------------------
// A file's root checked: SSP's namespace for its kind and a version SSP defines. `kind` is the namespace's key, `element` the root's
// expected local name. A draft from before 1.0 says another namespace or version, and is refused by name.
function checkedRoot(node, kind, element, fileName) {
    if (node.name !== element || node.uri !== sspNamespaces[kind]) {
        const draft = /pmsf|draft/i.test(String(node.uri ?? '')) || /draft/i.test(String(node.attributes.version ?? ''));
        if (draft) throw new SspError('ssp.draft', { file: fileName, version: String(node.attributes.version ?? node.uri ?? '') }, 'SSP_DRAFT');
        throw new SspError('ssp.wrongRoot', { file: fileName, element: node.name, expected: element, namespace: String(node.uri ?? '') }, 'SSP_NOT_SSP');
    }
    const version = node.attributes.version;
    if (!sspVersions.includes(version)) {
        if (version === undefined) throw new SspError('ssp.noVersion', { file: fileName }, 'SSP_VERSION');
        if (/draft/i.test(version)) throw new SspError('ssp.draft', { file: fileName, version }, 'SSP_DRAFT');
        throw new SspError('ssp.unknownVersion', { file: fileName, version }, 'SSP_VERSION');
    }
    return version;
}

// ---- Common parts ---------------------------------------------------------------------------------------------------------
const typeNames = ['Real', 'Float64', 'Float32', 'Integer', 'Int8', 'UInt8', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64', 'Boolean', 'String', 'Enumeration', 'Binary', 'Clock'];
export const sspTypeNames = Object.freeze([...typeNames]);
const floatTypes = new Set(['Real', 'Float64', 'Float32']);
const clockAttributes = { intervalVariability: 'text', intervalDecimal: 'number', shiftDecimal: 'number', supportsFraction: 'boolean', resolution: 'integer', intervalCounter: 'integer', shiftCounter: 'integer', priority: 'integer' };

// A connector's or dictionary entry's type (ssc:GTypeChoice): { name, unit?, enumeration?, mimeType?, ...clock } or null.
function typeOf(node) {
    // The type is an ssc element; a connector's clock references (ssd:Clock) share a name with the Clock type and are not it.
    const element = node.children.find((child) => child.uri === sspNamespaces.ssc && typeNames.includes(child.name));
    if (!element) return null;
    const type = { name: element.name };
    if (floatTypes.has(element.name) && element.attributes.unit !== undefined) type.unit = element.attributes.unit;
    if (element.name === 'Enumeration' && element.attributes.name !== undefined) type.enumeration = element.attributes.name;
    if (element.name === 'Binary' && element.attributes['mime-type'] !== undefined) type.mimeType = element.attributes['mime-type'];
    if (element.name === 'Clock') {
        for (const [name, kind] of Object.entries(clockAttributes)) {
            const text = element.attributes[name];
            if (text === undefined) continue;
            type[name] = kind === 'number' ? numberOf(text, name) : kind === 'integer' ? integerOf(text, name) : kind === 'boolean' ? booleanOf(text, name) : text;
        }
    }
    return type;
}

const dimensionsOf = (node) => childrenNamed(node, 'Dimension').map((dimension) => defined({
    size: integerOf(dimension.attributes.size, 'Dimension size'), sizeConnector: dimension.attributes.sizeConnector
}));

// A transformation on a connection or a mapping entry (ssc:GTransformationChoice), or null.
function transformationOf(node) {
    const linear = childNamed(node, 'LinearTransformation');
    if (linear) return defined({ kind: 'linear', factor: numberOf(linear.attributes.factor, 'factor'), offset: numberOf(linear.attributes.offset, 'offset') });
    for (const [element, kind] of [['BooleanMappingTransformation', 'boolean'], ['IntegerMappingTransformation', 'integer'], ['EnumerationMappingTransformation', 'enumeration']]) {
        const mapping = childNamed(node, element);
        if (!mapping) continue;
        const read = (text, what) => (kind === 'boolean' ? booleanOf(text, what) : kind === 'integer' ? String(integerOf(text, what)) : text);
        return { kind, entries: childrenNamed(mapping, 'MapEntry').map((entry) => ({ source: read(entry.attributes.source, 'MapEntry source'), target: read(entry.attributes.target, 'MapEntry target') })) };
    }
    return null;
}

const baseUnitExponents = ['kg', 'm', 's', 'A', 'K', 'mol', 'cd', 'rad'];
function unitsOf(node) {
    return childrenNamed(childNamed(node, 'Units'), 'Unit').map((unit) => {
        const base = childNamed(unit, 'BaseUnit');
        const baseUnit = {};
        for (const exponent of baseUnitExponents) if (base?.attributes[exponent] !== undefined) baseUnit[exponent] = integerOf(base.attributes[exponent], `BaseUnit ${exponent}`);
        if (base?.attributes.factor !== undefined) baseUnit.factor = numberOf(base.attributes.factor, 'BaseUnit factor');
        if (base?.attributes.offset !== undefined) baseUnit.offset = numberOf(base.attributes.offset, 'BaseUnit offset');
        return { name: unit.attributes.name ?? '', ...baseAttributes(unit), baseUnit, annotations: annotationsOf(unit) };
    });
}

function enumIntegerOf(text, what) {
    if (text === undefined) return undefined;
    const trimmed = String(text).trim();
    if (!/^[-+]?\d+$/.test(trimmed)) throw new SspError('ssp.notNumber', { what, text: trimmed }, 'SSP_INVALID');
    return String(BigInt(trimmed));
}

function enumerationsOf(node) {
    return childrenNamed(childNamed(node, 'Enumerations'), 'Enumeration').map((enumeration) => ({
        name: enumeration.attributes.name ?? '', ...baseAttributes(enumeration),
        items: childrenNamed(enumeration, 'Item').map((item) => ({ name: item.attributes.name ?? '', value: enumIntegerOf(item.attributes.value, 'Item value') })),
        annotations: annotationsOf(enumeration)
    }));
}

// ---- Parameter values (.ssv) ----------------------------------------------------------------------------------------------
const parameterValueTypes = ['Real', 'Float64', 'Float32', 'Integer', 'Int8', 'UInt8', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64', 'Boolean', 'String', 'Enumeration', 'Binary'];
function parameterOf(node) {
    const element = node.children.find((child) => parameterValueTypes.includes(child.name));
    const parameter = { name: node.attributes.name ?? '', ...baseAttributes(node), type: element?.name ?? null, values: [] };
    if (element) {
        // Numbers and Booleans as a whitespace-separated list in `value`; String, Enumeration and Binary in `value` or as Value elements.
        const listed = childrenNamed(element, 'Value').map((value) => value.attributes.value ?? '');
        if (['String', 'Enumeration', 'Binary'].includes(element.name)) {
            parameter.values = element.attributes.value !== undefined ? [element.attributes.value, ...listed] : listed;
            if (element.attributes.value === undefined && !listed.length) parameter.values = [];
        } else {
            parameter.values = listOf(element.attributes.value) ?? [];
        }
        if (floatTypes.has(element.name) && element.attributes.unit !== undefined) parameter.unit = element.attributes.unit;
        if (element.name === 'Enumeration' && element.attributes.name !== undefined) parameter.enumeration = element.attributes.name;
        if (element.name === 'Binary' && element.attributes['mime-type'] !== undefined) parameter.mimeType = element.attributes['mime-type'];
        if (listed.length) parameter.valueElements = true;
    }
    parameter.dimensions = dimensionsOf(node);
    parameter.annotations = annotationsOf(node);
    return parameter;
}

function parameterSetOf(node, fileName) {
    const version = checkedRoot(node, 'ssv', 'ParameterSet', fileName);
    return {
        version, name: node.attributes.name ?? '', ...baseAttributes(node), ...topLevelAttributes(node),
        parameters: childrenNamed(childNamed(node, 'Parameters'), 'Parameter').map(parameterOf),
        enumerations: enumerationsOf(node), units: unitsOf(node),
        metaData: metaDataOf(node), signatures: signaturesOf(node), annotations: annotationsOf(node)
    };
}

// The parameter set an .ssv file holds.
export function parseSsv(text, fileName = 'parameters.ssv') {
    return parameterSetOf(parseXmlTree(text, fileName), fileName);
}

// ---- Parameter mappings (.ssm) --------------------------------------------------------------------------------------------
function parameterMappingOf(node, fileName) {
    const version = checkedRoot(node, 'ssm', 'ParameterMapping', fileName);
    return {
        version, ...baseAttributes(node), ...topLevelAttributes(node),
        entries: childrenNamed(node, 'MappingEntry').map((entry) => ({
            source: entry.attributes.source ?? '', target: entry.attributes.target ?? '', ...baseAttributes(entry),
            ...defined({ suppressUnitConversion: booleanOf(entry.attributes.suppressUnitConversion, 'suppressUnitConversion') }),
            transformation: transformationOf(entry), annotations: annotationsOf(entry)
        })),
        metaData: metaDataOf(node), signatures: signaturesOf(node), annotations: annotationsOf(node)
    };
}

export function parseSsm(text, fileName = 'mapping.ssm') {
    return parameterMappingOf(parseXmlTree(text, fileName), fileName);
}

// ---- Signal dictionaries (.ssb) -------------------------------------------------------------------------------------------
function signalDictionaryOf(node, fileName) {
    const version = checkedRoot(node, 'ssb', 'SignalDictionary', fileName);
    return {
        version, ...baseAttributes(node), ...topLevelAttributes(node),
        entries: childrenNamed(node, 'DictionaryEntry').map((entry) => ({
            name: entry.attributes.name ?? '', ...baseAttributes(entry), type: typeOf(entry), dimensions: dimensionsOf(entry), annotations: annotationsOf(entry)
        })),
        enumerations: enumerationsOf(node), units: unitsOf(node),
        metaData: metaDataOf(node), signatures: signaturesOf(node), annotations: annotationsOf(node)
    };
}

export function parseSsb(text, fileName = 'signals.ssb') {
    return signalDictionaryOf(parseXmlTree(text, fileName), fileName);
}

// ---- The system structure description (.ssd) ------------------------------------------------------------------------------
function geometryOf(node, element) {
    const geometry = childNamed(node, element);
    if (!geometry) return null;
    const read = (name, kind) => {
        const text = geometry.attributes[name];
        if (text === undefined) return undefined;
        return kind === 'boolean' ? booleanOf(text, `${element} ${name}`) : kind === 'text' ? text : numberOf(text, `${element} ${name}`);
    };
    if (element === 'ConnectorGeometry') return defined({ x: read('x'), y: read('y'), systemInnerX: read('systemInnerX'), systemInnerY: read('systemInnerY') });
    if (element === 'SystemGeometry') return defined({ x1: read('x1'), y1: read('y1'), x2: read('x2'), y2: read('y2') });
    return defined({
        x1: read('x1'), y1: read('y1'), x2: read('x2'), y2: read('y2'), rotation: read('rotation'), iconSource: read('iconSource', 'text'),
        iconRotation: read('iconRotation'), iconFlip: read('iconFlip', 'boolean'), iconFixedAspectRatio: read('iconFixedAspectRatio', 'boolean')
    });
}

function connectorOf(node) {
    return {
        name: node.attributes.name ?? '', kind: node.attributes.kind ?? '', ...baseAttributes(node),
        type: typeOf(node), dimensions: dimensionsOf(node), clocks: childrenNamed(node, 'Clock').filter((clock) => clock.uri !== sspNamespaces.ssc).map((clock) => clock.attributes.name ?? ''),
        geometry: geometryOf(node, 'ConnectorGeometry'), annotations: annotationsOf(node)
    };
}

// The inline content of a ParameterValues or ParameterMapping element: its one SSP element, parsed, or null.
function inlineOf(node, kind, element, fileName) {
    const inner = node?.children.find((child) => child.name === element);
    if (!inner) return null;
    return kind === 'ssv' ? parameterSetOf(inner, fileName) : parameterMappingOf(inner, fileName);
}

function parameterBindingOf(node, fileName) {
    const mapping = childNamed(node, 'ParameterMapping');
    return {
        ...defined({ type: node.attributes.type, source: node.attributes.source, sourceBase: node.attributes.sourceBase, prefix: node.attributes.prefix }),
        ...baseAttributes(node),
        values: inlineOf(childNamed(node, 'ParameterValues'), 'ssv', 'ParameterSet', fileName),
        // ParameterValues present but empty (a source given) is kept apart from no element at all, so it is written as it came.
        ...(childNamed(node, 'ParameterValues') && !inlineOf(childNamed(node, 'ParameterValues'), 'ssv', 'ParameterSet', fileName) ? { emptyValues: true } : {}),
        mapping: mapping ? {
            ...defined({ type: mapping.attributes.type, source: mapping.attributes.source, sourceBase: mapping.attributes.sourceBase }),
            ...baseAttributes(mapping), inline: inlineOf(mapping, 'ssm', 'ParameterMapping', fileName)
        } : null,
        metaData: metaDataOf(node), signatures: signaturesOf(node), annotations: annotationsOf(node)
    };
}

function elementBase(node, fileName) {
    return {
        name: node.attributes.name ?? '', ...baseAttributes(node),
        connectors: childrenNamed(childNamed(node, 'Connectors'), 'Connector').map(connectorOf),
        geometry: geometryOf(node, 'ElementGeometry'),
        parameterBindings: childrenNamed(childNamed(node, 'ParameterBindings'), 'ParameterBinding').map((binding) => parameterBindingOf(binding, fileName)),
        metaData: metaDataOf(node), signatures: signaturesOf(node)
    };
}

function systemOf(node, fileName) {
    const elements = (childNamed(node, 'Elements')?.children ?? []).map((child) => {
        if (child.name === 'Component') {
            return {
                kind: 'component', ...elementBase(child, fileName),
                ...defined({ type: child.attributes.type, source: child.attributes.source, implementation: child.attributes.implementation }),
                annotations: annotationsOf(child)
            };
        }
        if (child.name === 'System') return { kind: 'system', ...systemOf(child, fileName) };
        if (child.name === 'SignalDictionaryReference') {
            return { kind: 'signalDictionaryReference', ...elementBase(child, fileName), dictionary: child.attributes.dictionary ?? '', annotations: annotationsOf(child) };
        }
        return null;
    }).filter(Boolean);
    const connections = childrenNamed(childNamed(node, 'Connections'), 'Connection').map((connection) => {
        const geometry = childNamed(connection, 'ConnectionGeometry');
        return {
            ...defined({
                startElement: connection.attributes.startElement, startConnector: connection.attributes.startConnector ?? '',
                startIndices: listOf(connection.attributes.startIndices)?.map((index) => integerOf(index, 'startIndices')),
                endElement: connection.attributes.endElement, endConnector: connection.attributes.endConnector ?? '',
                endIndices: listOf(connection.attributes.endIndices)?.map((index) => integerOf(index, 'endIndices')),
                suppressUnitConversion: booleanOf(connection.attributes.suppressUnitConversion, 'suppressUnitConversion')
            }),
            ...baseAttributes(connection),
            transformation: transformationOf(connection),
            geometry: geometry ? { pointsX: (listOf(geometry.attributes.pointsX) ?? []).map((value) => numberOf(value, 'pointsX')), pointsY: (listOf(geometry.attributes.pointsY) ?? []).map((value) => numberOf(value, 'pointsY')) } : null,
            annotations: annotationsOf(connection)
        };
    });
    const signalDictionaries = childrenNamed(childNamed(node, 'SignalDictionaries'), 'SignalDictionary').map((dictionary) => {
        const inner = dictionary.children.find((child) => child.name === 'SignalDictionary');
        return {
            name: dictionary.attributes.name ?? '', ...defined({ type: dictionary.attributes.type, source: dictionary.attributes.source }), ...baseAttributes(dictionary),
            inline: inner ? signalDictionaryOf(inner, fileName) : null
        };
    });
    return {
        ...elementBase(node, fileName),
        elements, connections, signalDictionaries,
        systemGeometry: geometryOf(node, 'SystemGeometry'),
        notes: childrenNamed(childNamed(node, 'GraphicalElements'), 'Note').map((note) => ({
            x1: numberOf(note.attributes.x1, 'Note x1'), y1: numberOf(note.attributes.y1, 'Note y1'), x2: numberOf(note.attributes.x2, 'Note x2'), y2: numberOf(note.attributes.y2, 'Note y2'), text: note.attributes.text ?? ''
        })),
        annotations: annotationsOf(node)
    };
}

// The system structure an .ssd file describes: { version, name, …top-level attributes, system, enumerations, units,
// defaultExperiment, metaData, signatures, annotations }. Refuses a file that is not XML, a draft from before 1.0, or a file that
// is not an SSD, each by name.
export function parseSsd(text, fileName = 'SystemStructure.ssd') {
    const root = parseXmlTree(text, fileName);
    const version = checkedRoot(root, 'ssd', 'SystemStructureDescription', fileName);
    const systemNode = childNamed(root, 'System');
    if (!systemNode) throw new SspError('ssp.noSystem', { file: fileName }, 'SSP_INVALID');
    const experiment = childNamed(root, 'DefaultExperiment');
    return {
        version, name: root.attributes.name ?? '', ...baseAttributes(root), ...topLevelAttributes(root),
        system: { kind: 'system', ...systemOf(systemNode, fileName) },
        enumerations: enumerationsOf(root), units: unitsOf(root),
        defaultExperiment: experiment ? {
            ...defined({ startTime: numberOf(experiment.attributes.startTime, 'startTime'), stopTime: numberOf(experiment.attributes.stopTime, 'stopTime') }),
            annotations: annotationsOf(experiment)
        } : null,
        metaData: metaDataOf(root), signatures: signaturesOf(root), annotations: annotationsOf(root)
    };
}

// ---- Writing ---------------------------------------------------------------------------------------------------------------
// What XML 1.0 cannot hold at all, even escaped (control characters but tab, newline and return; lone surrogates; U+FFFE and U+FFFF),
// is left out of what is written: a name with one is written without it.
const xmlInvalid = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const escapeText = (text) => String(text).replace(xmlInvalid, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text) => escapeText(text).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;').replace(/\t/g, '&#9;');
// A number as XML Schema's xs:double writes it: JavaScript's shortest round-trip form, INF and NaN as the schema spells them.
const doubleText = (value) => (value === Infinity ? 'INF' : value === -Infinity ? '-INF' : Number.isNaN(value) ? 'NaN' : String(value));
const attributeText = (value) => (typeof value === 'number' ? doubleText(value) : typeof value === 'boolean' ? String(value) : String(value));

// An element as text: `name` prefixed, attributes in the order given (undefined left out), children already text (or a generic
// raw element written by writeRaw).
function element(name, attributes = {}, children = [], indent = '') {
    const attributeList = Object.entries(attributes).filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => ` ${key}="${escapeAttribute(attributeText(value))}"`).join('');
    const inner = children.filter(Boolean);
    if (!inner.length) return `${indent}<${name}${attributeList}/>`;
    return `${indent}<${name}${attributeList}>\n${inner.join('\n')}\n${indent}</${name}>`;
}

const knownPrefix = new Map(Object.entries(sspNamespaces).map(([prefix, uri]) => [uri, prefix]));
// A raw element (an annotation's content, metadata) written back with its namespace declared where it is not one of SSP's.
function writeRaw(raw, indent, declared) {
    const scope = new Map(declared);
    const attributes = {};
    let prefix = raw.uri ? knownPrefix.get(raw.uri) ?? scope.get(raw.uri) : '';
    if (raw.uri && prefix === undefined) {
        prefix = raw.prefix && !Object.keys(sspNamespaces).includes(raw.prefix) ? raw.prefix : `ns${scope.size + 1}`;
        attributes[`xmlns:${prefix}`] = raw.uri;
        scope.set(raw.uri, prefix);
    }
    Object.assign(attributes, raw.attributes, raw.other ?? {});
    const name = prefix ? `${prefix}:${raw.name}` : raw.name;
    const attributeList = Object.entries(attributes).filter(([, value]) => value !== undefined).map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join('');
    const children = raw.children.map((child) => writeRaw(child, `${indent}  `, scope));
    if (!children.length && !raw.text) return `${indent}<${name}${attributeList}/>`;
    if (!children.length) return `${indent}<${name}${attributeList}>${escapeText(raw.text)}</${name}>`;
    return `${indent}<${name}${attributeList}>${raw.text ? escapeText(raw.text) : ''}\n${children.join('\n')}\n${indent}</${name}>`;
}

function annotationsText(owner, annotations, indent) {
    if (!annotations?.length) return null;
    return element(`${owner}:Annotations`, {}, annotations.map((annotation) => writeRaw(annotation, `${indent}  `, new Map())), indent);
}
const rawList = (items, indent) => (items ?? []).map((item) => writeRaw(item, indent, new Map()));

function typeText(type, indent, version) {
    if (!type) return null;
    // 1.0 knows Real, Integer, Boolean, String, Enumeration and Binary.
    const name = version === '1.0' ? ({ Float64: 'Real', Float32: 'Real' }[type.name] ?? (/^U?Int\d+$/.test(type.name) ? 'Integer' : type.name)) : type.name;
    const attributes = {};
    if (floatTypes.has(type.name)) attributes.unit = type.unit;
    if (type.name === 'Enumeration') attributes.name = type.enumeration;
    if (type.name === 'Binary') attributes['mime-type'] = type.mimeType;
    if (type.name === 'Clock') for (const key of Object.keys(clockAttributes)) attributes[key] = type[key];
    return element(`ssc:${name}`, attributes, [], indent);
}

const dimensionsText = (dimensions, indent) => (dimensions ?? []).map((dimension) => element('ssc:Dimension', { size: dimension.size, sizeConnector: dimension.sizeConnector }, [], indent));

function transformationText(transformation, indent) {
    if (!transformation) return null;
    if (transformation.kind === 'linear') return element('ssc:LinearTransformation', { factor: transformation.factor, offset: transformation.offset }, [], indent);
    const name = { boolean: 'BooleanMappingTransformation', integer: 'IntegerMappingTransformation', enumeration: 'EnumerationMappingTransformation' }[transformation.kind];
    return element(`ssc:${name}`, {}, transformation.entries.map((entry) => element('ssc:MapEntry', { source: entry.source, target: entry.target }, [], `${indent}  `)), indent);
}

function unitsText(owner, units, indent) {
    if (!units?.length) return null;
    return element(`${owner}:Units`, {}, units.map((unit) => element('ssc:Unit', { id: unit.id, description: unit.description, name: unit.name }, [
        element('ssc:BaseUnit', Object.fromEntries([...baseUnitExponents, 'factor', 'offset'].map((key) => [key, unit.baseUnit?.[key]])), [], `${indent}    `),
        annotationsText('ssc', unit.annotations, `${indent}    `)
    ], `${indent}  `)), indent);
}

function enumerationsText(owner, enumerations, indent) {
    if (!enumerations?.length) return null;
    return element(`${owner}:Enumerations`, {}, enumerations.map((enumeration) => element('ssc:Enumeration', { id: enumeration.id, description: enumeration.description, name: enumeration.name }, [
        ...enumeration.items.map((item) => element('ssc:Item', { name: item.name, value: item.value }, [], `${indent}    `)),
        annotationsText('ssc', enumeration.annotations, `${indent}    `)
    ], `${indent}  `)), indent);
}

const declarations = (prefixes) => Object.fromEntries(prefixes.map((prefix) => [`xmlns:${prefix}`, sspNamespaces[prefix]]));
const topLevelText = (model) => ({ author: model.author, fileversion: model.fileversion, copyright: model.copyright, license: model.license, generationTool: model.generationTool, generationDateAndTime: model.generationDateAndTime });
const withMeta = (version, model, indent) => (version === '1.0' ? [] : [...rawList(model.metaData, indent), ...rawList(model.signatures, indent)]);

function parameterSetText(set, indent, version, { declare = true } = {}) {
    const parameters = set.parameters.map((parameter) => {
        const typeName = version === '1.0' ? ({ Float64: 'Real', Float32: 'Real' }[parameter.type] ?? (/^U?Int\d+$/.test(parameter.type) ? 'Integer' : parameter.type)) : parameter.type;
        const textual = ['String', 'Enumeration', 'Binary'].includes(parameter.type);
        const attributes = {};
        if (textual && !parameter.valueElements) attributes.value = parameter.values[0];
        if (!textual) attributes.value = parameter.values.join(' ');
        if (floatTypes.has(parameter.type)) attributes.unit = parameter.unit;
        if (parameter.type === 'Enumeration') attributes.name = parameter.enumeration;
        if (parameter.type === 'Binary') attributes['mime-type'] = parameter.mimeType;
        const valueElements = textual && parameter.valueElements ? parameter.values.map((value) => element('ssv:Value', { value }, [], `${indent}        `)) : [];
        return element('ssv:Parameter', { id: parameter.id, description: parameter.description, name: parameter.name }, [
            parameter.type ? element(`ssv:${typeName}`, attributes, valueElements, `${indent}      `) : null,
            ...(version === '1.0' ? [] : dimensionsText(parameter.dimensions, `${indent}      `)),
            annotationsText('ssv', parameter.annotations, `${indent}      `)
        ], `${indent}    `);
    });
    return element('ssv:ParameterSet', {
        ...(declare ? declarations(['ssc', 'ssv']) : {}), version, id: set.id, description: set.description, name: set.name, ...topLevelText(set)
    }, [
        element('ssv:Parameters', {}, parameters, `${indent}  `),
        enumerationsText('ssv', set.enumerations, `${indent}  `),
        unitsText('ssv', set.units, `${indent}  `),
        ...withMeta(version, set, `${indent}  `),
        annotationsText('ssv', set.annotations, `${indent}  `)
    ], indent);
}

function parameterMappingText(mapping, indent, version, { declare = true } = {}) {
    return element('ssm:ParameterMapping', { ...(declare ? declarations(['ssc', 'ssm']) : {}), version, id: mapping.id, description: mapping.description, ...topLevelText(mapping) }, [
        ...mapping.entries.map((entry) => element('ssm:MappingEntry', { id: entry.id, description: entry.description, source: entry.source, target: entry.target, suppressUnitConversion: entry.suppressUnitConversion }, [
            transformationText(entry.transformation, `${indent}    `),
            annotationsText('ssm', entry.annotations, `${indent}    `)
        ], `${indent}  `)),
        ...withMeta(version, mapping, `${indent}  `),
        annotationsText('ssm', mapping.annotations, `${indent}  `)
    ], indent);
}

function signalDictionaryText(dictionary, indent, version, { declare = true } = {}) {
    return element('ssb:SignalDictionary', { ...(declare ? declarations(['ssc', 'ssb']) : {}), version, id: dictionary.id, description: dictionary.description, ...topLevelText(dictionary) }, [
        ...dictionary.entries.map((entry) => element('ssb:DictionaryEntry', { id: entry.id, description: entry.description, name: entry.name }, [
            typeText(entry.type, `${indent}    `, version),
            ...(version === '1.0' ? [] : dimensionsText(entry.dimensions, `${indent}    `)),
            annotationsText('ssb', entry.annotations, `${indent}    `)
        ], `${indent}  `)),
        enumerationsText('ssb', dictionary.enumerations, `${indent}  `),
        unitsText('ssb', dictionary.units, `${indent}  `),
        ...withMeta(version, dictionary, `${indent}  `),
        annotationsText('ssb', dictionary.annotations, `${indent}  `)
    ], indent);
}

function elementGeometryText(geometry, indent) {
    if (!geometry) return null;
    return element('ssd:ElementGeometry', {
        x1: geometry.x1, y1: geometry.y1, x2: geometry.x2, y2: geometry.y2, rotation: geometry.rotation, iconSource: geometry.iconSource,
        iconRotation: geometry.iconRotation, iconFlip: geometry.iconFlip, iconFixedAspectRatio: geometry.iconFixedAspectRatio
    }, [], indent);
}

function connectorsText(connectors, indent, version) {
    if (!connectors?.length) return null;
    return element('ssd:Connectors', {}, connectors.map((connector) => element('ssd:Connector', { id: connector.id, description: connector.description, name: connector.name, kind: connector.kind }, [
        typeText(connector.type, `${indent}    `, version),
        ...(version === '1.0' ? [] : dimensionsText(connector.dimensions, `${indent}    `)),
        ...(version === '1.0' ? [] : (connector.clocks ?? []).map((clock) => element('ssd:Clock', { name: clock }, [], `${indent}    `))),
        connector.geometry ? element('ssd:ConnectorGeometry', {
            x: connector.geometry.x, y: connector.geometry.y,
            ...(version === '1.0' ? {} : { systemInnerX: connector.geometry.systemInnerX, systemInnerY: connector.geometry.systemInnerY })
        }, [], `${indent}    `) : null,
        annotationsText('ssd', connector.annotations, `${indent}    `)
    ], `${indent}  `)), indent);
}

function parameterBindingsText(bindings, indent, version) {
    if (!bindings?.length) return null;
    return element('ssd:ParameterBindings', {}, bindings.map((binding) => element('ssd:ParameterBinding', {
        id: binding.id, description: binding.description, type: binding.type, source: binding.source, sourceBase: binding.sourceBase, prefix: binding.prefix
    }, [
        binding.values ? element('ssd:ParameterValues', {}, [parameterSetText(binding.values, `${indent}      `, version, { declare: false })], `${indent}    `)
            : binding.emptyValues ? element('ssd:ParameterValues', {}, [], `${indent}    `) : null,
        binding.mapping ? element('ssd:ParameterMapping', {
            id: binding.mapping.id, description: binding.mapping.description, type: binding.mapping.type, source: binding.mapping.source, sourceBase: binding.mapping.sourceBase
        }, [binding.mapping.inline ? parameterMappingText(binding.mapping.inline, `${indent}      `, version, { declare: false }) : null], `${indent}    `) : null,
        ...withMeta(version, binding, `${indent}    `),
        annotationsText('ssd', binding.annotations, `${indent}    `)
    ], `${indent}  `)), indent);
}

function elementText(item, indent, version) {
    const inner = `${indent}  `;
    const common = [
        connectorsText(item.connectors, inner, version),
        elementGeometryText(item.geometry, inner),
        parameterBindingsText(item.parameterBindings, inner, version),
        ...withMeta(version, item, inner)
    ];
    if (item.kind === 'component') {
        return element('ssd:Component', {
            id: item.id, description: item.description, name: item.name, type: item.type, source: item.source,
            implementation: version === '1.0' && item.implementation === 'ScheduledExecution' ? undefined : item.implementation
        }, [...common, annotationsText('ssd', item.annotations, inner)], indent);
    }
    if (item.kind === 'signalDictionaryReference') {
        return element('ssd:SignalDictionaryReference', { id: item.id, description: item.description, name: item.name, dictionary: item.dictionary }, [...common, annotationsText('ssd', item.annotations, inner)], indent);
    }
    return systemText(item, indent, version);
}

function systemText(system, indent, version) {
    const inner = `${indent}  `;
    return element('ssd:System', { id: system.id, description: system.description, name: system.name }, [
        connectorsText(system.connectors, inner, version),
        elementGeometryText(system.geometry, inner),
        parameterBindingsText(system.parameterBindings, inner, version),
        ...withMeta(version, system, inner),
        system.elements?.length ? element('ssd:Elements', {}, system.elements.map((item) => elementText(item, `${inner}  `, version)), inner) : null,
        system.connections?.length ? element('ssd:Connections', {}, system.connections.map((connection) => element('ssd:Connection', {
            id: connection.id, description: connection.description,
            startElement: connection.startElement, startConnector: connection.startConnector,
            startIndices: version === '1.0' ? undefined : connection.startIndices?.join(' '),
            endElement: connection.endElement, endConnector: connection.endConnector,
            endIndices: version === '1.0' ? undefined : connection.endIndices?.join(' '),
            suppressUnitConversion: connection.suppressUnitConversion
        }, [
            transformationText(connection.transformation, `${inner}    `),
            connection.geometry ? element('ssd:ConnectionGeometry', { pointsX: connection.geometry.pointsX.map(doubleText).join(' '), pointsY: connection.geometry.pointsY.map(doubleText).join(' ') }, [], `${inner}    `) : null,
            annotationsText('ssd', connection.annotations, `${inner}    `)
        ], `${inner}  `)), inner) : null,
        system.signalDictionaries?.length ? element('ssd:SignalDictionaries', {}, system.signalDictionaries.map((dictionary) => element('ssd:SignalDictionary', {
            id: dictionary.id, description: dictionary.description, type: dictionary.type, source: dictionary.source, name: dictionary.name
        }, [dictionary.inline ? signalDictionaryText(dictionary.inline, `${inner}    `, version, { declare: false }) : null], `${inner}  `)), inner) : null,
        system.systemGeometry ? element('ssd:SystemGeometry', { x1: system.systemGeometry.x1, y1: system.systemGeometry.y1, x2: system.systemGeometry.x2, y2: system.systemGeometry.y2 }, [], inner) : null,
        system.notes?.length ? element('ssd:GraphicalElements', {}, system.notes.map((note) => element('ssd:Note', { x1: note.x1, y1: note.y1, x2: note.x2, y2: note.y2, text: note.text }, [], `${inner}  `)), inner) : null,
        annotationsText('ssd', system.annotations, inner)
    ], indent);
}

const xmlDeclaration = '<?xml version="1.0" encoding="UTF-8"?>\n';

// What in a model needs SSP 2.0, each said by name: what keeps it from being written as 1.0 (docs/proposals/ssp.md, Which SSP
// version). An empty list when it fits in 1.0.
export function ssp1Problems(ssd) {
    const problems = [];
    const kinds1 = new Set(['input', 'output', 'parameter', 'calculatedParameter', 'inout']);
    // SSP 1.0's types (its schema's TypeChoice: Real, Integer, Boolean, String, Enumeration, Binary), read as FMI 2.0 reads them: Real
    // is 64 bits, Integer 32. 2.0's Float64 and Int32 are those exactly; Float32 and the other integer sizes are not, and need 2.0.
    const types1 = new Set(['Real', 'Integer', 'Boolean', 'String', 'Enumeration', 'Binary', 'Float64', 'Int32']);
    const visit = (item, path) => {
        const where = path ? `${path}.${item.name}` : item.name;
        if (item.kind === 'component' && item.source === undefined) problems.push({ what: 'abstract', name: where });
        if (item.kind === 'component' && item.type?.startsWith(modelicaComponentType)) problems.push({ what: 'modelica', name: where });
        if (item.kind === 'component' && item.implementation === 'ScheduledExecution') problems.push({ what: 'scheduledExecution', name: where });
        for (const connector of item.connectors ?? []) {
            const name = `${where}.${connector.name}`;
            if (!kinds1.has(connector.kind)) problems.push({ what: 'kind', name, kind: connector.kind });
            if (connector.type && !types1.has(connector.type.name)) problems.push({ what: 'type', name, type: connector.type.name });
            if (connector.dimensions?.length) problems.push({ what: 'array', name });
            if (connector.clocks?.length) problems.push({ what: 'clock', name });
        }
        if (item.metaData?.length || item.signatures?.length) problems.push({ what: 'metaData', name: where });
        for (const child of item.elements ?? []) visit(child, where);
    };
    visit(ssd.system, '');
    if (ssd.metaData?.length || ssd.signatures?.length) problems.push({ what: 'metaData', name: ssd.name });
    return problems;
}

// The text of an .ssd file for `ssd`, as `version` ('2.0' by default, or '1.0' when the model fits: ssp1Problems).
export function writeSsd(ssd, { version = ssd.version ?? '2.0' } = {}) {
    if (!sspVersions.includes(version)) throw new SspError('ssp.unknownVersion', { file: 'SystemStructure.ssd', version: String(version) }, 'SSP_VERSION');
    if (version === '1.0') {
        const problems = ssp1Problems(ssd);
        if (problems.length) throw new SspError('ssp.needs2', { names: problems.map((problem) => problem.name).join(', ') }, 'SSP_NEEDS_2');
    }
    return xmlDeclaration + element('ssd:SystemStructureDescription', {
        ...declarations(['ssc', 'ssd', 'ssv', 'ssm', 'ssb']), version, id: ssd.id, description: ssd.description, name: ssd.name, ...topLevelText(ssd)
    }, [
        systemText(ssd.system, '  ', version),
        enumerationsText('ssd', ssd.enumerations, '  '),
        unitsText('ssd', ssd.units, '  '),
        ssd.defaultExperiment ? element('ssd:DefaultExperiment', { startTime: ssd.defaultExperiment.startTime, stopTime: ssd.defaultExperiment.stopTime }, [annotationsText('ssd', ssd.defaultExperiment.annotations, '    ')], '  ') : null,
        ...withMeta(version, ssd, '  '),
        annotationsText('ssd', ssd.annotations, '  ')
    ]) + '\n';
}

export const writeSsv = (set, { version = set.version ?? '2.0' } = {}) => `${xmlDeclaration}${parameterSetText(set, '', version)}\n`;
export const writeSsm = (mapping, { version = mapping.version ?? '2.0' } = {}) => `${xmlDeclaration}${parameterMappingText(mapping, '', version)}\n`;
export const writeSsb = (dictionary, { version = dictionary.version ?? '2.0' } = {}) => `${xmlDeclaration}${signalDictionaryText(dictionary, '', version)}\n`;

// ---- Units ---------------------------------------------------------------------------------------------------------------
// A unit's SI value of a quantity given in it (FMI 2.0 §2.2.2, which SSP's BaseUnit follows, 4.4.2.1): si = factor · value + offset.
// The factor and offset taking a value in unit `from` to unit `to` (to = factor · from + offset), or null when the two are not the
// same quantity (different exponents) or one is not known. `units` is the file's ssc:Unit list.
export function unitConversion(from, to, units) {
    const find = (name) => (units ?? []).find((unit) => unit.name === name && unit.baseUnit);
    const a = find(from);
    const b = find(to);
    if (!a || !b) return null;
    if (baseUnitExponents.some((exponent) => (a.baseUnit[exponent] ?? 0) !== (b.baseUnit[exponent] ?? 0))) return null;
    const fa = a.baseUnit.factor ?? 1;
    const oa = a.baseUnit.offset ?? 0;
    const fb = b.baseUnit.factor ?? 1;
    const ob = b.baseUnit.offset ?? 0;
    return { factor: fa / fb, offset: (oa - ob) / fb };
}

// ---- Parameter bindings and their priority (5.2.3) ------------------------------------------------------------------------
// Every value a system's parameter bindings give, by hierarchical name from `system` (an element's own connector "C.k", a nested
// one "S.C.k", one of the system's own connectors "k"). At one level a later binding wins over an earlier one; a binding of an
// outer system wins over one of an element inside it (applied after it). For a component referencing an SSD or SSP (SSP 2.0.1
// §5.2.3), bindings on the component count as top-level bindings of the referenced system, applied after that system's own
// bindings so they win over them, and still under the enclosing system's bindings. A binding with a mapping gives only its mapped
// values, under the names they are mapped to, each through its transformation; a prefix is put before every name of its set first.
// `readFile(path, { base, component })` gives the text of a file a binding names (its `source`, resolved against `base`: 'SSD' or
// the component's source), or throws. `resolveSystem(component)` optionally returns `{ system, readFile?, units? }` for a
// component referencing an SSD/SSP. Returns { values: Map(name → { parameter, transformation, suppressUnitConversion, origin, units, enumerations }),
// problems: [{ name, origin, error }] }.
export function resolveParameterValues(system, { readFile = () => { throw new SspError('ssp.noFile', {}, 'SSP_MISSING_FILE'); }, resolveSystem = null, units = [], enumerations = [] } = {}) {
    const values = new Map();
    const problems = [];
    const applyBindings = (item, prefixPath, component, reader, ownerUnits, ownerEnumerations) => {
        for (const binding of item.parameterBindings ?? []) {
            let set = binding.values;
            const origin = binding.source ?? 'inline';
            if (!set && binding.source !== undefined) {
                try {
                    set = parseSsv(reader(binding.source, { base: binding.sourceBase ?? 'SSD', component }), binding.source);
                } catch (error) {
                    problems.push({ name: prefixPath || item.name, origin, error });
                    continue;
                }
            }
            if (!set) continue;
            let mapping = binding.mapping?.inline ?? null;
            if (!mapping && binding.mapping?.source !== undefined) {
                try {
                    mapping = parseSsm(reader(binding.mapping.source, { base: binding.mapping.sourceBase ?? 'SSD', component }), binding.mapping.source);
                } catch (error) {
                    problems.push({ name: prefixPath || item.name, origin: binding.mapping.source, error });
                    continue;
                }
            }
            const prefix = binding.prefix ?? '';
            const setUnits = [...(set.units ?? []), ...(ownerUnits ?? [])];
            const setEnumerations = [...(set.enumerations ?? []), ...(ownerEnumerations ?? [])];
            for (const parameter of set.parameters) {
                const named = `${prefix}${parameter.name}`;
                const targets = mapping ? mapping.entries.filter((entry) => entry.source === named) : [{ target: named, transformation: null }];
                for (const target of targets) {
                    const name = prefixPath ? `${prefixPath}.${target.target}` : target.target;
                    values.set(name, { parameter, transformation: target.transformation ?? null, suppressUnitConversion: target.suppressUnitConversion ?? false, origin, units: setUnits, enumerations: setEnumerations });
                }
            }
        }
    };
    const visit = (item, path, reader, ownerUnits, ownerEnumerations, extraBindings = null, extraComponent = null, extraReader = null) => {
        for (const child of item.elements ?? []) {
            const childPath = path ? `${path}.${child.name}` : child.name;
            if (child.kind === 'system') {
                visit(child, childPath, reader, ownerUnits, ownerEnumerations);
            } else {
                const referenced = resolveSystem ? resolveSystem(child) : null;
                if (referenced?.system) {
                    visit(referenced.system, childPath, referenced.readFile ?? reader, referenced.units ?? ownerUnits, referenced.enumerations ?? ownerEnumerations, child.parameterBindings, child, reader);
                } else {
                    applyBindings(child, childPath, child, reader, ownerUnits, ownerEnumerations);
                }
            }
        }
        // The system's own bindings last: they win over everything inside it.
        applyBindings(item, path, null, reader, ownerUnits, ownerEnumerations);
        // Bindings on a component referencing an SSD/SSP act as top-level bindings of that system, winning over its own.
        if (extraBindings?.length) {
            applyBindings({ name: extraComponent?.name ?? item.name, parameterBindings: extraBindings }, path, extraComponent, extraReader ?? reader, ownerUnits, ownerEnumerations);
        }
    };
    visit(system, '', readFile, units, enumerations);
    return { values, problems };
}

// Looks up an enumeration item's integer value by item name. Checks `enumName` across `list` (in scope order).
// Returns { value } (as a safe JS number), or { reason, detail } when missing or outside safe integer precision.
function enumerationItemValue(itemName, enumName, list) {
    if (!enumName) return { reason: 'enumerationUnknown', detail: itemName };
    const definition = (list ?? []).find((item) => item.name === enumName);
    if (!definition) return { reason: 'enumerationUnknown', detail: `${enumName}.${itemName}` };
    const found = (definition.items ?? []).find((item) => item.name === itemName);
    if (!found) return { reason: 'enumerationUnknown', detail: `${enumName}.${itemName}` };
    const num = Number(found.value);
    if (!Number.isSafeInteger(num)) return { reason: 'enumerationRange', detail: `${enumName}.${itemName} = ${found.value}` };
    return { value: num };
}

// A parameter's value as Konjugate takes it: one finite number, or { reason } saying why not (a String, Binary or array; an
// Enumeration whose type or item name cannot be resolved). Booleans as 1 or 0. Enumerations are resolved by item name using
// `entry.enumerations` then `enumerations` (and falling back to `targetEnumeration` when the SSV omits `name`). Per SSP 2.0.1
// §5.3.2, automatic unit conversion runs *before* a linear transformation (`target = lFactor * (uFactor * source + uOffset) + lOffset`).
// Integer/boolean mappings match after rounding to the nearest integer (`Math.floor(value + 0.5)`).
export function parameterNumber(entry, { targetUnit = null, convertUnit = null, targetEnumeration = null, enumerations = [], targetEnumerations = null } = {}) {
    const { parameter, transformation, suppressUnitConversion = false, units = [], enumerations: entryEnumerations = [] } = entry;
    const allEnumerations = [...entryEnumerations, ...(enumerations ?? [])];
    const resolvedTargetEnumerations = targetEnumerations ? [...targetEnumerations, ...entryEnumerations] : allEnumerations;
    if (!parameter.type) return { reason: 'noValue' };
    if (['String', 'Binary'].includes(parameter.type)) return { reason: 'type', type: parameter.type };
    if (parameter.values.length !== 1 || parameter.dimensions?.length) return { reason: 'array' };
    const text = parameter.values[0].trim();
    if (parameter.type === 'Enumeration') {
        const sourceEnum = parameter.enumeration ?? targetEnumeration;
        if (transformation?.kind === 'enumeration') {
            const match = transformation.entries.find((item) => item.source === text);
            const targetEnum = targetEnumeration ?? sourceEnum;
            if (!match) return { reason: 'enumerationUnknown', detail: sourceEnum ? `${sourceEnum}.${text}` : text };
            return enumerationItemValue(match.target, targetEnum, targetEnumeration ? resolvedTargetEnumerations : allEnumerations);
        }
        const resolved = enumerationItemValue(text, sourceEnum, parameter.enumeration ? allEnumerations : resolvedTargetEnumerations);
        if (resolved.reason) return resolved;
        if (!transformation) return { value: resolved.value };
        let value = resolved.value;
        if (transformation.kind === 'linear') {
            return { value: (transformation.factor ?? 1) * value + (transformation.offset ?? 0) };
        }
        if (transformation.kind === 'integer' || transformation.kind === 'boolean') {
            const rounded = Math.floor(value + 0.5);
            const found = transformation.entries.find((item) => Number(item.source === true ? 1 : item.source === false ? 0 : item.source) === rounded);
            if (found) value = Number(found.target === true ? 1 : found.target === false ? 0 : found.target);
        }
        return { value };
    }
    let value;
    if (parameter.type === 'Boolean') value = text === 'true' || text === '1' ? 1 : text === 'false' || text === '0' ? 0 : NaN;
    else value = text === 'INF' ? Infinity : text === '-INF' ? -Infinity : Number(text);
    if (!Number.isFinite(value)) return { reason: 'notNumber', text };
    const applyUnitConversion = () => {
        const fromUnit = parameter.unit;
        if (!fromUnit || !targetUnit || fromUnit === targetUnit || suppressUnitConversion) return null;
        const conversion = convertUnit ? convertUnit(fromUnit, targetUnit, units) : unitConversion(fromUnit, targetUnit, units);
        if (!conversion) return { reason: 'unitConversion', fromUnit, toUnit: targetUnit };
        value = conversion.factor * value + conversion.offset;
        return null;
    };
    if (transformation?.kind === 'linear') {
        const unitError = applyUnitConversion();
        if (unitError) return unitError;
        value = (transformation.factor ?? 1) * value + (transformation.offset ?? 0);
    } else if (transformation?.kind === 'integer' || transformation?.kind === 'boolean') {
        const rounded = Math.floor(value + 0.5);
        const found = transformation.entries.find((item) => Number(item.source === true ? 1 : item.source === false ? 0 : item.source) === rounded);
        if (found) value = Number(found.target === true ? 1 : found.target === false ? 0 : found.target);
    } else if (transformation?.kind === 'enumeration') {
        return { reason: 'enumerationUnknown', detail: parameter.type };
    } else {
        const unitError = applyUnitConversion();
        if (unitError) return unitError;
    }
    return { value };
}
