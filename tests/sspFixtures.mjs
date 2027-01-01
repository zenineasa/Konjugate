/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// The SSP fixtures (tests/fixtures/ssp/) as the tests use them: the hand-written cases, the OMSimulator packages put back together
// with the tutorial FMUs they were built from (each FMU's SHA-256 checked against fmus.json), and the tutorial FMUs installed in a
// library for an import. No Electron.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { unzipSync } from 'fflate';
import { installOrReuseFmu, sha256Hex } from '../src/fmuPackage.mjs';
import { describeInstalledFmuPorts } from '../src/fmuDescription.mjs';
import { chooseFmuBinary } from '../src/fmiBinary.mjs';
import { generateFmuPackage } from '../src/fmiExport.mjs';
import { buildInstalledFmu } from '../src/fmuBuilds.mjs';
import { findCCompiler } from './engine/fixtures/fmuSourceBuildReference.mjs';
import { writeSspArchive } from '../src/sspPackage.mjs';
import { engineOptions, exampleFolder, exportDocument } from '../scripts/fmiExamples.mjs';

// The checkout. In the packaged app's interaction tests this file is inside the app's archive, which holds no fixtures, built engine or
// sources to build with: those tests run from the checkout (scripts/runPackagedInteractionTests.mjs), so it is the working directory then.
export const root = /\.asar[\\/]/.test(import.meta.dirname) ? process.cwd() : join(import.meta.dirname, '..');
export const fixtures = join(root, 'tests', 'fixtures', 'ssp');

// Every file under `directory`, as { path in it: bytes }.
export async function filesUnder(directory) {
    const files = {};
    const walk = async (folder) => {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
            const path = join(folder, entry.name);
            if (entry.isDirectory()) await walk(path);
            else files[relative(directory, path).split('\\').join('/')] = new Uint8Array(await readFile(path));
        }
    };
    await walk(directory);
    return files;
}

// An OMSimulator fixture ('TwoFmus' or 'Nested') as the .ssp OMSimulator wrote: its SSD and parameter files, and the FMUs it
// held, which are the tutorial FMUs byte for byte.
export async function omSimulatorPackage(name) {
    const about = JSON.parse(await readFile(join(fixtures, 'omsimulator', 'fmus.json'), 'utf8'));
    const own = await filesUnder(join(fixtures, 'omsimulator', name));
    delete own['reference.csv'];
    const files = { ...own };
    for (const entry of about.packages[name].entries) {
        if (files[entry]) continue;
        const fmu = about.files[entry];
        const bytes = new Uint8Array(await readFile(join(root, fmu.from)));
        if (sha256Hex(bytes) !== fmu.sha256) throw new Error(`${fmu.from} is not the FMU OMSimulator packed as ${entry} (its SHA-256 differs).`);
        files[entry] = bytes;
    }
    return { bytes: writeSspArchive(files), files, entries: about.packages[name].entries };
}

// OMSimulator's results: { columns, rows } with the last row at each time (the one after the connections were updated).
export async function omSimulatorReference(name) {
    const lines = (await readFile(join(fixtures, 'omsimulator', name, 'reference.csv'), 'utf8')).trim().split('\n');
    const columns = lines[0].split(',').map((column) => column.trim().replace(/^"|"$/g, ''));
    const byTime = new Map();
    for (const line of lines.slice(1)) {
        const values = line.split(',').map(Number);
        byTime.set(values[0], values);
    }
    return { columns, rows: [...byTime.values()] };
}

// What src/main.mjs's import does with an FMU, without the app: installed in `directory` (or the same archive reused) and its ports
// read. An FMU that cannot be read is refused with its message. One with no binary for this computer and its sources (the tutorial
// FMUs on an Intel Mac) is built from them, as the app builds it when its run asks (src/fmuBuilds.mjs), with this computer's compiler
// or KONJUGATE_CXX's, by the engine at `engine`; a build that fails throws, naming the FMU and the compiler's first error.
export function libraryPreparer(directory, { engine = defaultEngine } = {}) {
    return async (bytes) => {
        let installed;
        try {
            installed = await installOrReuseFmu(directory, Buffer.from(bytes));
        } catch (error) {
            return { refused: { reason: 'unreadable', detail: error.message } };
        }
        await buildWhereNoBinary(directory, installed, bytes, engine);
        return { guid: installed.guid, version: installed.version, ports: await describeInstalledFmuPorts(directory, installed.guid, installed.version) };
    };
}

const defaultEngine = join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine');
let compilerHere = null;
async function buildWhereNoBinary(directory, installed, bytes, engine) {
    const files = unzipSync(new Uint8Array(bytes));
    const description = Buffer.from(files['modelDescription.xml'] ?? []).toString('utf8');
    const modelIdentifier = /modelIdentifier="([^"]*)"/.exec(description)?.[1];
    const fmiVersion = /fmiVersion="([^"]*)"/.exec(description)?.[1];
    if (!modelIdentifier || !fmiVersion || !Object.keys(files).some((path) => path.startsWith('sources/'))) return;
    if (!(await chooseFmuBinary({ fmiVersion, modelIdentifier }, async (path) => files[path] ?? null)).error) return;
    compilerHere ??= findCCompiler(process.env.KONJUGATE_CXX ? { cxxOverride: process.env.KONJUGATE_CXX } : {});
    const built = await buildInstalledFmu({ fmuDirectory: directory, guid: installed.guid, version: installed.version, engine, sdkPath: join(root, 'engine'), compiler: await compilerHere });
    if (built.status !== 'built' && built.status !== 'cached') throw new Error(`${modelIdentifier} has no binary for this computer, and building it from its sources ${built.status}: ${built.message ?? ''}`);
}

// A shipped example FMU (examples/fmi/) that runs on this computer, as a path: the committed file where its binary runs here, else the
// same FMU exported here from its project as tests/engine/fmiExamples.mjs exports it (the committed files carry only the binary of the
// computer that generated them, see examples/fmi/README.md, so on Linux and Windows the checks run today's export, whose
// modelDescription.xml, GUID included, fmiExamples.mjs holds equal to the committed one). Written into `directory`, once a run.
const examplesHere = new Map();
export function exampleFmuHere(example, fmiVersion, directory) {
    const key = `${example.name} ${fmiVersion} ${directory}`;
    if (!examplesHere.has(key)) examplesHere.set(key, (async () => {
        const committedPath = join(root, 'examples', 'fmi', exampleFolder(example, fmiVersion), `${example.name}.fmu`);
        const committed = unzipSync(new Uint8Array(await readFile(committedPath)));
        const modelIdentifier = /modelIdentifier="([^"]*)"/.exec(Buffer.from(committed['modelDescription.xml']).toString('utf8'))[1];
        const choice = await chooseFmuBinary({ fmiVersion, modelIdentifier }, async (path) => committed[path] ?? null);
        if (!choice.error) return committedPath;
        const freshPath = join(directory, `${example.name}-${fmiVersion}-here.fmu`);
        await writeFile(freshPath, await generateFmuPackage(await exportDocument(example), { modelName: example.name, engineOptions, fmiVersion, stopTime: example.stopTime }));
        return freshPath;
    })());
    return examplesHere.get(key);
}
