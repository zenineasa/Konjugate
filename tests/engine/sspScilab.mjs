/* Copyright © 2026 Zenin Easa Panthakkalakath */

// Konjugate's SSP exports through Scilab/Xcos 2027 (docs/proposals/ssp.md, The round trip; a free, open-source tool listed for SSP 2.0
// import and export, from another vendor), run by hand like tests/engine/sspOmsimulator.mjs: Scilab is CeCILL software, only run here,
// never shipped. Its command line is taken from KONJUGATE_SCILAB (macOS: scilab-<version>.app/Contents/bin/scilab; Windows:
// <install>\bin\WScilex-cli.exe; Linux: <install>/bin/scilab-cli); without it the test says it was skipped.
//
//   KONJUGATE_SCILAB=/path/to/scilab npm run test:sspScilab
//
// For each export tests/sspToolCases.mjs lists (OMSimulator's cases), as SSP 2.0 and, where it fits, SSP 1.0:
//   1. Scilab opens it (scicosDiagramToScilab, as Xcos opens a file) and says what it sees: each FMU component as an FMU block with
//      its file and connectors, each system connector, each connection; compared with what Konjugate wrote;
//   2. Scilab saves it back as SSP, and Konjugate opens what it saved and runs it with the exported settings: Konjugate's own results
//      again, and what changed in the system is listed.
// Scilab is not asked to run the systems: it runs FMUs only on Windows and Linux on x86-64, and there its SSP import leaves each FMU
// block for Xcos to finish (no simulation function until the block is opened), marks every FMU as FMI 2.0 Co-Simulation, and turns
// parameter connectors into inputs (tests/fixtures/ssp/scilab/README.md). Every difference is listed by name with why; one not listed
// fails the test, and so does a listed one no longer found. A case whose FMUs have no binary for this computer is read and saved by
// Scilab but not run again by Konjugate. KONJUGATE_SCILAB_KEEP=1 keeps the files. Scilab's own tests hold an SSP written by easySSP
// (modules/scicos/tests/nonreg_tests/issue_17575.ssp), which Konjugate opens as well.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { arch, platform, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { unzipSync } from 'fflate';
import { runWithEngine } from '../../src/engineAdapter.mjs';
import { executionProjectDocument } from '../../src/subsystems.mjs';
import { stripEdgeGroups } from '../../src/edgeGroups.mjs';
import { readSspArchive } from '../../src/sspPackage.mjs';
import { parseSsd } from '../../src/sspModel.mjs';
import { importSspSystem } from '../../src/sspImport.mjs';
import { buildSspExport } from '../../src/sspExportBuild.mjs';
import { compareSspRuns } from '../../src/fmuComparison.mjs';
import { libraryPreparer, root } from '../sspFixtures.mjs';
import { toolCases } from '../sspToolCases.mjs';
import { shapeDifferences, sspShape } from '../sspShape.mjs';

const scilab = process.env.KONJUGATE_SCILAB;
if (!scilab || !existsSync(scilab)) {
    console.log('- skipped: Scilab not found (set KONJUGATE_SCILAB to Scilab\'s command line: scilab-<version>.app/Contents/bin/scilab on macOS, <install>\\bin\\WScilex-cli.exe on Windows, <install>/bin/scilab-cli on Linux).');
    process.exit(0);
}

const engineOptions = { applicationPath: root, resourcesPath: '', packaged: false };
const directory = await mkdtemp(join(tmpdir(), 'konjugateSspScilab-'));
const work = join(directory, 'work');
const findings = { cases: 0, read: 0, saved: 0, reopened: 0, rerun: 0, values: 0 };
const report = process.env.KONJUGATE_SCILAB_REPORT === '1';

// ---- Scilab ---------------------------------------------------------------------------------------------------------------------

// A Scilab string literal: Scilab doubles a quote inside one. Paths are written with forward slashes, which Scilab takes everywhere.
const scilabString = (text) => `"${String(text).replace(/\\/g, '/').replace(/"/g, '""').replace(/'/g, '\'\'')}"`;

// The script for one case: open the SSP, write what Scilab sees (one fact a line, tab-separated) and save it back. Scilab's reasons
// for refusing a file are printed on its console, so the console goes to a log beside it.
function caseScript({ ssp, back, facts, log }) {
    return `funcprot(0); mode(-1); lines(0);
diary(${scilabString(log)}, "new");
fd = mopen(${scilabString(facts)}, "wt");
try
  loadXcosLibs(); loadScicos();
  scs_m = scicosDiagramToScilab(${scilabString(ssp)});
  mfprintf(fd, "read\\tok\\t%g\\n", scs_m.props.tf);
  for i = 1:length(scs_m.objs)
    o = scs_m.objs(i);
    if typeof(o) == "Block" then
      e = o.graphics.exprs; if typeof(e) <> "string" then e = ""; end
      if size(e, "*") == 0 then e = ""; end
      il = o.graphics.in_label; if size(il, "*") == 0 then il = ""; end
      ol = o.graphics.out_label; if size(ol, "*") == 0 then ol = ""; end
      mfprintf(fd, "block\\t%d\\t%s\\t%s\\t%s\\t%s\\t%s\\n", i, o.gui, o.model.label, e(1), strcat(il, ";"), strcat(ol, ";"));
    elseif typeof(o) == "Link" then
      mfprintf(fd, "link\\t%d\\t%d\\t%d\\t%d\\n", o.from(1), o.from(2), o.to(1), o.to(2));
    end
  end
  try
    scicosDiagramToScilab(${scilabString(back)}, scs_m);
    mfprintf(fd, "saved\\tok\\n");
  catch
    mfprintf(fd, "saved\\terror\\t%s\\n", strsubst(lasterror(), ascii(10), " "));
  end
catch
  mfprintf(fd, "read\\terror\\t%s\\n", strsubst(lasterror(), ascii(10), " "));
end
mclose(fd);
diary(0);
exit
`;
}

// Runs Scilab on one script, at most two minutes: a dialog Scilab opens on its console would wait for an answer forever.
function runScilab(script) {
    const args = platform() === 'win32' ? ['-quit', '-f', script] : ['-nwni', '-quit', '-f', script];
    return spawnSync(scilab, args, { encoding: 'utf8', timeout: 120000, input: '', env: { ...process.env, SCIHOME: join(work, 'scihome') }, maxBuffer: 64 * 1024 * 1024 });
}

// What Scilab said it saw, from the facts file: { read: { ok, error, stopTime }, saved, blocks: Map(index → block), links }.
function parseFacts(text) {
    const result = { read: { ok: false, error: 'Scilab wrote nothing' }, saved: { ok: false }, blocks: new Map(), links: [] };
    for (const line of text.split(/\r?\n/).filter(Boolean)) {
        const [kind, ...fields] = line.split('\t');
        if (kind === 'read') result.read = fields[0] === 'ok' ? { ok: true, stopTime: Number(fields[1]) } : { ok: false, error: fields.slice(1).join(' ') };
        else if (kind === 'saved') result.saved = fields[0] === 'ok' ? { ok: true } : { ok: false, error: fields.slice(1).join(' ') };
        else if (kind === 'block') {
            const [index, gui, label, file, inputs, outputs] = fields;
            result.blocks.set(Number(index), { gui, label, file, inputs: inputs ? inputs.split(';') : [], outputs: outputs ? outputs.split(';') : [] });
        } else if (kind === 'link') {
            const [from, fromPort, to, toPort] = fields.map(Number);
            result.links.push({ from, fromPort, to, toPort });
        }
    }
    return result;
}

// ---- What each side says the system is --------------------------------------------------------------------------------------

// Konjugate's export as a flat list of facts: "component Room Room.fmu", "connector y output", "connection Room.T → Pid.measurement".
function ourFacts(pkg) {
    const ssd = parseSsd(new TextDecoder().decode(pkg.read(pkg.ssds[0])));
    const facts = new Set();
    const system = ssd.system;
    for (const connector of system.connectors ?? []) facts.add(`connector ${connector.name} ${connector.kind}`);
    for (const element of system.elements ?? []) {
        if (element.kind === 'component' && element.source?.endsWith('.fmu')) facts.add(`component ${element.name} ${basename(element.source)}`);
        else facts.add(`element ${element.name} ${element.kind}`);
    }
    const end = (element, connector) => (element ? `${element}.${connector}` : connector);
    for (const connection of system.connections ?? []) facts.add(`connection ${end(connection.startElement, connection.startConnector)} → ${end(connection.endElement, connection.endConnector)}`);
    return { facts, stopTime: ssd.defaultExperiment?.stopTime === undefined ? null : Number(ssd.defaultExperiment.stopTime) };
}

// Scilab's diagram as the same facts: an FMU block is a component, an SSP connector block a system connector, a link a connection
// named by the ports' labels (a connector block by its own).
function scilabFacts(result) {
    const facts = new Set();
    const portName = (block, port, side) => {
        if (!block) return '?';
        if (block.gui !== 'FMU_WRAPPER') return block.label;
        return `${block.label}.${(side === 'out' ? block.outputs : block.inputs)[port - 1] ?? `#${port}`}`;
    };
    for (const block of result.blocks.values()) {
        if (block.gui === 'FMU_WRAPPER') facts.add(`component ${block.label} ${block.file}`);
        else if (block.gui === 'SSPInputConnector') facts.add(`connector ${block.label} input`);
        else if (block.gui === 'SSPOutputConnector') facts.add(`connector ${block.label} output`);
        else facts.add(`block ${block.label} ${block.gui}`);
    }
    for (const link of result.links) facts.add(`connection ${portName(result.blocks.get(link.from), link.fromPort, 'out')} → ${portName(result.blocks.get(link.to), link.toPort, 'in')}`);
    return facts;
}

// A shape with each unit's base unit as SSP means it: an exponent left out is 0, a factor 1 and an offset 0 (Scilab writes them all).
function meaningOf(shape) {
    const units = (shape.units ?? []).map((unit) => ({ ...unit, baseUnit: Object.fromEntries(Object.entries(unit.baseUnit ?? {}).map(([key, value]) => [key, Number(value)]).filter(([key, value]) => !(key === 'factor' ? value === 1 : value === 0)).sort()) }));
    return { ...shape, units };
}

// The paths where two shapes differ, each once and named by the elements on it ("system.elements[Room].geometry").
function shapePaths(a, b) {
    const named = (rootNode, path) => {
        let node = rootNode;
        return path.split('.').filter(Boolean).map((key) => {
            const label = Array.isArray(node) && node[key] ? `[${node[key].name ?? node[key].start ?? key}]` : `.${key}`;
            node = node?.[key];
            return label;
        }).join('').replace(/^\./, '');
    };
    // A connector's kind and a parameter's value are said with both sides, as what Scilab did to them is the finding.
    const said = (difference) => {
        const name = named(a, difference.path);
        if (/\.kind$/.test(name) || /^values\./.test(name)) return `${name}: ${JSON.stringify(difference.a ?? null)} → ${JSON.stringify(difference.b ?? null)}`;
        return name.replace(/\.(x1|y1|x2|y2|x|y)$/, '');
    };
    return [...new Set(shapeDifferences(a, b).map(said))];
}

// Whether every FMU in the package has a binary this computer runs.
const platformFolders = { 'darwin arm64': ['darwin64', 'aarch64-darwin'], 'darwin x64': ['darwin64', 'x86_64-darwin'], 'win32 x64': ['win64', 'x86_64-windows'], 'win32 arm64': ['aarch64-windows'], 'linux x64': ['linux64', 'x86_64-linux'], 'linux arm64': ['aarch64-linux'] }[`${platform()} ${arch()}`] ?? [];
function fmusWithoutBinary(pkg) {
    const without = [];
    for (const name of pkg.names.filter((entry) => entry.endsWith('.fmu'))) {
        const names = Object.keys(unzipSync(pkg.read(name), { filter: (file) => file.name.startsWith('binaries/') }));
        if (!names.some((entry) => platformFolders.some((folder) => entry.startsWith(`binaries/${folder}/`)))) without.push(basename(name));
    }
    return without;
}

async function runKonjugate(document, settings, what) {
    const flat = stripEdgeGroups(executionProjectDocument(document));
    flat.requires = (flat.requires ?? []).filter((entry) => entry !== 'fmuAttachments' && entry !== 'fmuStartValues');
    const outcome = await runWithEngine(JSON.stringify(flat), { ...settings, pacing: { mode: 'fastest' } }, { ...engineOptions, fmuDirectory: directory, disabledFmuKeys: [] });
    if (!outcome.available) throw new Error(`${what}: the engine was not available.`);
    if (outcome.error || !outcome.result) throw new Error(`${what}: the run failed: ${outcome.error ?? outcome.diagnostics ?? 'no result'}`);
    return outcome.result.samples;
}

// ---- What is known -------------------------------------------------------------------------------------------------------------

// Each case's known differences with Scilab, by stage: [{ match, why, required }], each required where the export holds what it is
// about, so a fixed Scilab or a changed export shows here. The evidence for each is in tests/fixtures/ssp/scilab/README.md.
const why = {
    unknown: (element) => `Scilab's SSP reader does not know ${element} and refuses the file (modules/xcos, its SSP import), though it is valid SSP and passes the official schema`,
    experiment: 'Scilab does not write a DefaultExperiment when it saves: its diagram keeps the stop time but not the SSP element',
    runSettings: 'without the DefaultExperiment Konjugate\'s step and output interval are lost too: Scilab keeps Konjugate\'s kj:Run annotation, but moves it from the DefaultExperiment to the file\'s root, where it says nothing about the run',
    parameterKind: 'Scilab turns a component\'s parameter connector into an input (its FMU block has inputs and outputs only), and saves it so',
    values: 'Scilab does not keep the parameter set\'s values: the system\'s ParameterBindings come back empty',
    valuesRun: 'with the parameter set\'s values gone, the FMUs run with their own start values',
    elementGeometry: 'Scilab does not write an element\'s geometry when it saves (drawing only)',
    connectorGeometry: 'Scilab writes a geometry for every connector, placed on its block\'s edge (drawing only)',
    systemConnectorGeometry: 'a system connector\'s geometry, which Scilab writes, is not kept by Konjugate, which draws its root ports itself (drawing only)'
};
const refusedBy = { kelvin: 'LinearTransformation (SystemStructureCommon)', transforms: 'LinearTransformation (SystemStructureCommon)', ssp1Pid: 'LinearTransformation (SystemStructureCommon)', mapEdge: 'IntegerMappingTransformation (SystemStructureCommon)', enumeration: 'EnumerationMappingTransformation (SystemStructureCommon)', dictionary: 'SignalDictionaryReference (SystemStructureDescription)', inoutDictionary: 'SignalDictionaryReference (SystemStructureDescription)', nested: 'Enumerations (SystemStructureDescription)' };
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function scilabExpectations(item, pkg) {
    const known = { read: [], resave: [] };
    const add = (stage, match, reason, required = true) => known[stage].push({ match, why: reason, required });
    if (refusedBy[item.kind]) {
        add('read', new RegExp(`^not read: unknown ${escape(refusedBy[item.kind])}$`), why.unknown(refusedBy[item.kind].split(' ')[0]));
        return known;
    }
    const ssd = parseSsd(new TextDecoder().decode(pkg.read(pkg.ssds[0])));
    const elements = ssd.system.elements ?? [];
    const systemConnectors = ssd.system.connectors ?? [];
    const values = Object.keys(sspShape(pkg).values);
    add('resave', /^changed: experiment$/, why.experiment, ssd.defaultExperiment !== undefined);
    add('resave', /^run settings lost: /, why.runSettings);
    add('resave', /^changed: system\.elements\[[^\]]+\]\.connectors\[[^\]]+\]\.kind: "parameter" → "input"$/, why.parameterKind, elements.some((element) => (element.connectors ?? []).some((connector) => connector.kind === 'parameter')));
    add('resave', /^changed: values\.[^:]+: .+ → null$/, why.values, values.length > 0);
    add('resave', /^rerun differs: /, why.valuesRun, values.length > 0);
    add('resave', /^changed: system\.elements\[[^\]]+\]\.geometry$/, why.elementGeometry, elements.some((element) => element.geometry));
    add('resave', /^changed: system\.elements\[[^\]]+\]\.connectors\[[^\]]+\]\.geometry$/, why.connectorGeometry, false);
    add('resave', /^changed: system\.connectors\[[^\]]+\]\.geometry$/, why.connectorGeometry, false);
    for (const connector of systemConnectors) add('resave', new RegExp(`^reopened without ${escape(connector.name)} \\(notKept: connectorGeometry\\)$`), why.systemConnectorGeometry);
    return known;
}

// ---- The run --------------------------------------------------------------------------------------------------------------------

const fileSafe = (name) => name.replace(/[^A-Za-z0-9]+/g, '-');
try {
    await mkdir(join(work, 'scihome'), { recursive: true });
    const list = await toolCases(directory);
    const results = [];
    for (const item of list) {
        findings.cases += 1;
        const { bytes, plan } = await buildSspExport(structuredClone(item.document), {
            fmuDirectory: directory, engineOptions, name: item.exportName ?? item.name.replace(/ SSP .*$/, '').replace(/\./g, ''), sspVersion: item.sspVersion, fmiVersion: item.fmiVersion,
            componentFmus: item.componentFmus === true, project: item.project ?? null
        });
        const base = join(work, fileSafe(item.name));
        const files = { ssp: `${base}.ssp`, back: `${base} back.ssp`, facts: `${base}.facts.txt`, log: `${base}.log`, script: `${base}.sce` };
        await writeFile(files.ssp, bytes);
        await writeFile(files.script, caseScript(files));
        const driver = runScilab(files.script);
        const timedOut = driver.error?.code === 'ETIMEDOUT' || driver.signal === 'SIGTERM';
        const result = parseFacts(existsSync(files.facts) ? await readFile(files.facts, 'utf8') : '');
        if (timedOut) result.read = result.read.ok ? result.read : { ok: false, error: 'Scilab did not finish in two minutes' };
        // Scilab's parser says why it refused a file on the console: "Unknown "LinearTransformation" element name on namespace …".
        const console_ = existsSync(files.log) ? await readFile(files.log, 'utf8') : `${driver.stdout ?? ''}${driver.stderr ?? ''}`;
        const unknown = [...console_.matchAll(/Unknown "([^"]+)" (element|attribute) name on namespace (\S+)/g)].map((match) => `${match[1]} (${match[3].split('/').pop()})`);
        results.push({ item, plan, bytes, files, result, unknown });
    }

    const lines = [];
    const failures = [];
    for (const { item, plan, bytes, files, result, unknown } of results) {
        const pkg = readSspArchive(bytes, { fileName: `${item.name}.ssp` });
        const expected = scilabExpectations(item, pkg);
        const caseLines = [];
        const run = item.document.runConfigurations.find((entry) => entry.id === item.document.activeRunConfigurationId) ?? item.document.runConfigurations[0];
        const settings = { targetTime: Number(run.targetTime), globalTimeStep: Number(run.globalTimeStep), outputInterval: Number(run.outputInterval ?? run.globalTimeStep) };

        // 1. What Scilab sees.
        const readFindings = [];
        if (!result.read.ok) readFindings.push(`not read: ${unknown.length ? `unknown ${[...new Set(unknown)].join(', ')}` : result.read.error}`);
        else {
            findings.read += 1;
            const mine = ourFacts(pkg);
            const theirs = scilabFacts(result);
            for (const fact of mine.facts) if (!theirs.has(fact)) readFindings.push(`Scilab lacks: ${fact}`);
            for (const fact of theirs) if (!mine.facts.has(fact)) readFindings.push(`Scilab adds: ${fact}`);
            if (mine.stopTime !== null && mine.stopTime !== result.read.stopTime) readFindings.push(`stop time ${mine.stopTime} in the SSP, ${result.read.stopTime} read by Scilab`);
        }

        // 2. What Scilab saves, opened by Konjugate and run.
        const saveFindings = [];
        if (result.read.ok && !result.saved.ok) saveFindings.push(`not saved: ${result.saved.error}`);
        else if (result.read.ok) {
            findings.saved += 1;
            try {
                const backBytes = new Uint8Array(await readFile(files.back));
                const backPkg = readSspArchive(backBytes, { fileName: `${item.name} back.ssp` });
                const back = await importSspSystem(backPkg, { prepareFmu: libraryPreparer(directory) });
                findings.reopened += 1;
                for (const entry of back.report.notBroughtIn) saveFindings.push(`reopened without ${entry.name} (${entry.kind}: ${entry.reason})`);
                const annotations = (text) => new Set(text.match(/<kj:[A-Za-z]+/g)?.map((tag) => tag.slice(1)) ?? []);
                const backAnnotations = annotations(backPkg.ssds.length ? new TextDecoder().decode(backPkg.read(backPkg.ssds[0])) : '');
                for (const tag of annotations(plan.files[pkg.ssds[0]] ?? '')) if (!backAnnotations.has(tag)) saveFindings.push(`Konjugate's ${tag} annotation not kept`);
                for (const path of shapePaths(meaningOf(sspShape(pkg)), meaningOf(sspShape(backPkg)))) saveFindings.push(`changed: ${path}`);
                const backRun = back.document.runConfigurations[0];
                if (backRun.globalTimeStep !== settings.globalTimeStep || backRun.outputInterval !== settings.outputInterval || backRun.targetTime !== settings.targetTime) {
                    saveFindings.push(`run settings lost: ${backRun.targetTime ?? 'no'} s, step ${backRun.globalTimeStep} s, output every ${backRun.outputInterval} s reopened; ${settings.targetTime} s, ${settings.globalTimeStep} s and ${settings.outputInterval} s exported`);
                }
                // Run with the exported settings, so what the structure gives back is compared; only where the FMUs run here.
                const without = fmusWithoutBinary(pkg);
                if (without.length) caseLines.push(`  not run again here: no binary for this computer in ${without.join(', ')}`);
                else {
                    const opened = await importSspSystem(pkg, { prepareFmu: libraryPreparer(directory) });
                    const ours = await runKonjugate(opened.document, settings, `${item.name} (Konjugate's export)`);
                    const again = await runKonjugate(back.document, settings, `${item.name} (saved by Scilab)`);
                    const comparison = compareSspRuns({ original: { document: opened.document, samples: ours, settings }, opened: { document: back.document, samples: again, settings }, modelName: item.name });
                    findings.rerun += 1;
                    findings.values += comparison.values ?? 0;
                    if (comparison.status !== 'identical') saveFindings.push(`rerun differs: largest ${comparison.largest} (${comparison.first?.name} at t = ${comparison.first?.time} s)`);
                    if (comparison.notInExport.length) saveFindings.push(`rerun: not compared ${comparison.notInExport.join(', ')}`);
                }
            } catch (error) {
                saveFindings.push(`not reopened: ${error.message}`);
            }
        }

        for (const [stageName, found] of [['read', readFindings], ['resave', saveFindings]]) {
            const known = expected[stageName] ?? [];
            const unexplained = found.filter((finding) => !known.some((entry) => entry.match.test(finding)));
            const unmet = known.filter((entry) => entry.required !== false && !found.some((finding) => entry.match.test(finding)));
            for (const finding of found) {
                const entry = known.find((candidate) => candidate.match.test(finding));
                caseLines.push(`  ${stageName}: ${finding}${entry ? ` (${entry.why})` : ' (NOT EXPLAINED)'}`);
            }
            for (const entry of unmet) caseLines.push(`  ${stageName}: expected but not found: ${entry.match} (${entry.why})`);
            if (unexplained.length || unmet.length) failures.push({ name: item.name, stageName, unexplained, unmet: unmet.map((entry) => String(entry.match)) });
        }
        const status = `${result.read.ok ? '' : 'not '}read, ${result.saved.ok ? '' : 'not '}saved`;
        lines.push(`${caseLines.some((line) => !line.includes('not run again here')) ? '•' : '✓'} ${item.name}: ${status}.`, ...caseLines);
    }
    for (const line of lines) console.log(line);

    // easySSP's file in Scilab's tests: Konjugate opens it, its component without an implementation as a placeholder.
    const scilabRoot = [dirname(dirname(scilab)), join(dirname(dirname(scilab)), 'share', 'scilab')].find((candidate) => existsSync(join(candidate, 'modules', 'scicos')));
    const easySsp = scilabRoot && join(scilabRoot, 'modules', 'scicos', 'tests', 'nonreg_tests', 'issue_17575.ssp');
    if (easySsp && existsSync(easySsp)) {
        const opened = await importSspSystem(readSspArchive(new Uint8Array(await readFile(easySsp)), { fileName: 'issue_17575.ssp' }), { prepareFmu: libraryPreparer(directory) });
        const notIn = opened.report.notBroughtIn.filter((entry) => entry.kind !== 'notKept').map((entry) => `${entry.kind} ${entry.name}: ${entry.reason}`);
        assert.equal(opened.report.generationTool, 'orchideo | easySSP (eXXcellent solutions GmbH)', 'Scilab\'s test file was written by easySSP.');
        assert.deepEqual(notIn, ['placeholder mycomponent: abstract'], 'easySSP\'s component without an implementation (source="") is a placeholder.');
        console.log(`✓ easySSP's SSP in Scilab's tests (issue_17575.ssp) opened: ${opened.document.nodes.length} ports and mycomponent as a placeholder.`);
    } else console.log('- easySSP\'s SSP in Scilab\'s tests not found beside this Scilab.');

    if (!report) assert.deepEqual(failures, [], 'Every difference with Scilab is a known one, and every known one is still there.');
    console.log(`✓ Scilab: ${findings.cases} SSPs Konjugate exported; ${findings.read} read, ${findings.saved} saved back, ${findings.reopened} of those opened by Konjugate and ${findings.rerun} run again (${findings.values} values compared with Konjugate's export)${failures.length ? `; ${failures.length} unexplained (report mode)` : '; every difference listed above is a known one'}.`);
} finally {
    if (process.env.KONJUGATE_SCILAB_KEEP) console.log(`Kept: ${work}`);
    else await rm(directory, { recursive: true, force: true });
}
