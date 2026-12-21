/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The SSP exports another tool is given in the checks run by hand (tests/engine/sspOmsimulator.mjs, tests/engine/sspScilab.mjs): the
// shipped FMI examples as a part Konjugate builds (SSP 2.0 with FMI 2.0 and 3.0, and SSP 1.0), each example FMU beside a part
// Konjugate runs, the PID controller, the PID controller in kelvin, a nested system with a Konjugate part, stage 5's options
// (components as their own FMUs, the Konjugate project included), and the hand-written SSP systems a tool can run, opened by Konjugate
// and exported again. Each case is { name, kind, document, sspVersion, fmiVersion, ... }; the FMUs the documents use are installed in
// `directory`, the FMU library the checks run with.

import { readFile } from 'node:fs/promises';
import { arch, platform } from 'node:os';
import { basename, join } from 'node:path';
import { unzipSync } from 'fflate';
import { decodeProjectBundle, encodeProjectFile } from '../src/projectFile.mjs';
import { installOrReuseFmu } from '../src/fmuPackage.mjs';
import { readSspArchive, writeSspArchive } from '../src/sspPackage.mjs';
import { importSspSystem } from '../src/sspImport.mjs';
import { exampleFolder, exportDocument, fmiExamples } from '../scripts/fmiExamples.mjs';
import { libraryPreparer, root } from './sspFixtures.mjs';
import { chainedGains, fmuBesideKonjugate, kelvinPid, nestedWithKonjugatePart } from './sspExportCases.mjs';
import { ssp1Case, syntheticSspCases } from './sspSyntheticCases.mjs';

export async function toolCases(directory) {
    const list = [];
    for (const example of fmiExamples) {
        const document = await exportDocument(example);
        document.runConfigurations[0].targetTime = example.stopTime;
        list.push({ name: `${example.name} SSP 2.0`, kind: 'part', example: example.name, document, sspVersion: '2.0', fmiVersion: '2.0' });
        list.push({ name: `${example.name} SSP 2.0 FMI 3.0`, kind: 'part', example: example.name, document, sspVersion: '2.0', fmiVersion: '3.0' });
        list.push({ name: `${example.name} SSP 1.0`, kind: 'part', example: example.name, document, sspVersion: '1.0', fmiVersion: '2.0' });
    }
    for (const example of fmiExamples) {
        for (const fmiVersion of ['2.0', '3.0']) {
            const fmuPath = join(root, 'examples', 'fmi', exampleFolder(example, fmiVersion), `${example.name}.fmu`);
            const document = await fmuBesideKonjugate(directory, fmuPath, { step: example.stepSize, output: example.stepSize, stop: example.stopTime });
            list.push({ name: `${example.name} FMI ${fmiVersion} as a node SSP 2.0`, kind: 'node', example: example.name, document, sspVersion: '2.0', fmiVersion });
            if (fmiVersion === '2.0') list.push({ name: `${example.name} FMI 2.0 as a node SSP 1.0`, kind: 'node', example: example.name, document, sspVersion: '1.0', fmiVersion });
            // The same with the project named as a project often is, with spaces: the part Konjugate builds is named without them
            // (ThermalEquilibriumAsANode), as OMSimulator cannot run a component whose name has one.
            if (fmiVersion === '2.0' && example === fmiExamples[0]) list.push({ name: `${example.name} FMI 2.0 as a node, its project named with spaces SSP 2.0`, exportName: `${example.name} as a node`, kind: 'spacedName', example: example.name, document, sspVersion: '2.0', fmiVersion });
        }
    }
    const bundle = await decodeProjectBundle(await readFile(join(root, 'examples', 'pidController', 'HeatedRoomPid.kjt')));
    for (const attachment of bundle.attachments ?? []) await installOrReuseFmu(directory, Buffer.from(attachment.buffer));
    const pid = JSON.parse(bundle.content);
    list.push({ name: 'HeatedRoomPid SSP 2.0', kind: 'pid', document: pid, sspVersion: '2.0', fmiVersion: '2.0' });
    list.push({ name: 'HeatedRoomPid SSP 1.0', kind: 'pid', document: pid, sspVersion: '1.0', fmiVersion: '2.0' });
    list.push({ name: 'HeatedRoomPid in kelvin SSP 1.0', kind: 'kelvin', document: kelvinPid(pid), sspVersion: '1.0', fmiVersion: '2.0' });
    list.push({ name: 'Nested with a Konjugate part SSP 2.0', kind: 'nested', document: await nestedWithKonjugatePart(directory), sspVersion: '2.0', fmiVersion: '2.0' });
    // Stage 5's options: Components as their own FMUs (two instances sharing one component's FMU, chained), and Include the Konjugate
    // project (extra/com.konjugate/, which another tool should leave alone when it runs the system).
    const gains = chainedGains().document;
    list.push({ name: 'Chained gains as their own FMUs SSP 2.0', kind: 'components', document: gains, sspVersion: '2.0', fmiVersion: '2.0', componentFmus: true });
    list.push({ name: 'Chained gains as their own FMUs SSP 1.0', kind: 'components', document: gains, sspVersion: '1.0', fmiVersion: '2.0', componentFmus: true });
    const project = { kjt: new Uint8Array(await encodeProjectFile(`${JSON.stringify(pid, null, 4)}\n`, {})), fileName: 'HeatedRoomPid.kjt', requires: pid.requires ?? [], konjugateVersion: 'test', encrypted: false };
    list.push({ name: 'HeatedRoomPid with its project SSP 1.0', kind: 'withProject', document: pid, sspVersion: '1.0', fmiVersion: '2.0', project });
    // The hand-written SSP systems, opened by Konjugate and exported again. The placeholder and Model Exchange ones are left out: their
    // abstract component has no FMU, so no tool can run them.
    const fmus = {
        dahlquist: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Dahlquist.fmu'))),
        feedthrough: new Uint8Array(await readFile(join(root, 'examples', 'tutorialFmus', 'Feedthrough.fmu')))
    };
    const synthetic = Object.entries(syntheticSspCases(fmus)).filter(([name]) => !['placeholder', 'meOnly'].includes(name));
    const ssp1 = ssp1Case({
        thermalEquilibrium: new Uint8Array(await readFile(join(root, 'examples', 'fmi', 'ThermalEquilibrium', 'ThermalEquilibrium.fmu'))),
        pidController: new Uint8Array(await readFile(join(root, 'examples', 'pidController', 'PidController.fmu')))
    });
    for (const [name, item] of [...synthetic, ['ssp1Pid', ssp1]]) {
        const opened = await importSspSystem(readSspArchive(writeSspArchive(item.files), { fileName: item.fileName }), { prepareFmu: libraryPreparer(directory) });
        list.push({ name: `${name} SSP 2.0`, kind: name, document: opened.document, sspVersion: '2.0', fmiVersion: '2.0' });
        if (name === 'ssp1Pid') list.push({ name: `${name} SSP 1.0`, kind: name, document: opened.document, sspVersion: '1.0', fmiVersion: '2.0' });
    }
    return list;
}

// Whether every FMU in the package has a binary this computer runs.
const platformFolders = { 'darwin arm64': ['darwin64', 'aarch64-darwin'], 'darwin x64': ['darwin64', 'x86_64-darwin'], 'win32 x64': ['win64', 'x86_64-windows'], 'win32 arm64': ['aarch64-windows'], 'linux x64': ['linux64', 'x86_64-linux'], 'linux arm64': ['aarch64-linux'] }[`${platform()} ${arch()}`] ?? [];
export function fmusWithoutBinary(pkg) {
    const without = [];
    for (const name of pkg.names.filter((entry) => entry.endsWith('.fmu'))) {
        const names = Object.keys(unzipSync(pkg.read(name), { filter: (file) => file.name.startsWith('binaries/') }));
        if (!names.some((entry) => platformFolders.some((folder) => entry.startsWith(`binaries/${folder}/`)))) without.push(basename(name));
    }
    return without;
}
