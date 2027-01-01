/* Copyright © 2027 Zenin Easa Panthakkalakath */

// What an installed FMU offers and how it runs here, for the app's FMU cards (ports, About this FMU, Every platform), as the engine reads it
// (`konjugate describeFmu`, engine/src/fmuResolution.cpp; docs/proposals/engineCommandLine.md, stage 5): the engine reads the FMU's
// modelDescription.xml, chooses its binary for this computer and finds the builds kept here, as it does when it runs one, and its sentences
// are said here in the person's language.

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEnginePath } from './enginePath.mjs';
import { installedFmuArchive } from './fmuPackage.mjs';
import { FmiResolutionError, fmuRefusalError, sayEngineMessage } from './fmuRefusals.mjs';

export { FmiResolutionError };

const versionPattern = /^[0-9A-Za-z][0-9A-Za-z.+-]*$/;
const applicationPath = fileURLToPath(new URL('..', import.meta.url));

// The engine this runs: the one named (options.engine), else the app's, found as a run finds it.
async function engineFor(options) {
    if (options.engine) return options.engine;
    return resolveEnginePath({
        applicationPath: options.applicationPath ?? applicationPath,
        resourcesPath: options.resourcesPath ?? process.resourcesPath ?? '',
        packaged: options.packaged ?? applicationPath.includes(`app.asar${sep}`)
    });
}

function runEngine(executable, args) {
    return new Promise((done, fail) => {
        const child = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
        let stderr = '';
        child.stderr.on('data', (chunk) => { stderr += chunk; });
        child.once('error', fail);
        child.once('close', (code) => done({ code, stderr }));
    });
}

// An installed FMU's ports as a node's implementation names them, and how it runs here: { name, fmiVersion, interfaces, modelExchange?,
// inputs, outputs, notExposed, units?, enumerations?, binary, about } (the engine's describeFmu, its sentences said in the person's
// language). `options`: { engine, cache } (the engine, else the app's; the cache folder the engine keeps its own builds in, else its
// default, which is the app's).
export async function describeInstalledFmuPorts(fmuDirectory, guid, version, options = {}) {
    if (!fmuDirectory) throw new FmiResolutionError('fmiResolver.directoryMissing', {}, 'FMU_DIRECTORY_MISSING');
    if (typeof guid !== 'string' || !guid || typeof version !== 'string' || !versionPattern.test(version)) {
        throw new FmiResolutionError('fmiResolver.referenceNamed', {}, 'FMU_REFERENCE_INVALID');
    }
    const fmusRoot = resolve(fmuDirectory, 'fmus');
    const fmuRoot = resolve(fmusRoot, guid, version);
    if (!fmuRoot.startsWith(`${fmusRoot}${sep}`)) throw new FmiResolutionError('fmiResolver.unsafePath', {}, 'FMU_REFERENCE_INVALID');
    const executable = await engineFor(options);
    if (!executable) throw new FmiResolutionError('fmiResolver.engineMissing', {}, 'ENGINE_UNAVAILABLE');
    const directory = await mkdtemp(join(tmpdir(), 'konjugateFmu-'));
    try {
        const reportPath = join(directory, 'fmu.json');
        const { code, stderr } = await runEngine(executable, ['describeFmu', fmuRoot, '--report', reportPath, '--library', resolve(fmuDirectory),
            ...(options.cache ? ['--cache', options.cache] : [])]);
        const answer = JSON.parse(await readFile(reportPath, 'utf8').catch(() => 'null'));
        if (code !== 0) {
            // An FMU not installed is said as the app said it, by its ID and version.
            if (answer?.code === 'FMU_NOT_INSTALLED') throw new FmiResolutionError('fmiResolver.notInstalled', { guid, version }, 'FMU_NOT_INSTALLED');
            const refusal = answer ? fmuRefusalError({ code: answer.code.toLowerCase().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), values: answer.values }) : null;
            throw refusal ?? new Error(stderr.trim() || `The engine stopped with code ${code}.`); // i18n-ignore: the engine's own words, for a failure no person should meet
        }
        answer.binary = sayEngineMessage(answer.binary);
        if (answer.about?.build) {
            answer.about.build.problems = answer.about.build.problems.map(sayEngineMessage);
            if (answer.about.build.recipe?.compilerReason) answer.about.build.recipe.compilerReason = sayEngineMessage(answer.about.build.recipe.compilerReason);
        }
        // The installed FMU's archive, as a project keeps it (stage 8): its SHA-256 and size.
        const archive = await installedFmuArchive(fmuDirectory, guid, version).catch(() => null);
        if (archive && answer.about) Object.assign(answer.about, { archiveSha256: archive.sha256, archiveBytes: archive.buffer.length });
        return answer;
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
