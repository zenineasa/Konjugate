/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// File › Export › SSP… in the main process (docs/proposals/ssp.md, stage 4): the plan src/sspExport.mjs makes of a project, with what
// each FMU node's FMU offers read from the library, then each Konjugate part built by FMU export (src/fmiExport.mjs generateFmuPackage)
// and each FMU node's FMU copied from the library byte for byte, put together as one .ssp. The tests build packages the same way.

import { createHash } from 'node:crypto';
import { describeInstalledFmuPorts } from './fmuDescription.mjs';
import { installedFmuArchive } from './fmuPackage.mjs';
import { generateFmuPackage } from './fmiExport.mjs';
import { assembleSspPackage, planSspExport, sspReadme } from './sspExport.mjs';

// What every FMU node of `document` (its definitions' too) offers, read from the library at `fmuDirectory`: a function of an
// implementation, as planSspExport takes it.
export async function libraryFmuPorts(document, fmuDirectory) {
    const ports = new Map();
    const key = (implementation) => `${implementation.fmuId}\u0000${implementation.fmuVersion}`;
    const walk = async (doc) => {
        for (const node of doc?.nodes ?? []) {
            const implementation = node.implementation;
            if (implementation?.kind !== 'fmi' || ports.has(key(implementation))) continue;
            ports.set(key(implementation), await describeInstalledFmuPorts(fmuDirectory, implementation.fmuId, implementation.fmuVersion).catch(() => null));
        }
        for (const definition of doc?.subsystemDefinitions ?? []) await walk(definition.document);
    };
    await walk(document);
    return (implementation) => ports.get(key(implementation)) ?? null;
}

// The plan alone, for the dialog: whether 1.0 fits, the units written by name, what keeps it from being exported, what does not come
// back. Builds nothing.
export async function checkSspExport(document, { fmuDirectory, name = 'Model', sspVersion = '2.0', fmiVersion = '2.0', stopTime = null, ownership = null, componentFmus = false } = {}) { // i18n-ignore: the SSP's model name when none is given, a name inside the package
    const fmuPorts = await libraryFmuPorts(document, fmuDirectory);
    return planSspExport(document, { name, sspVersion, fmiVersion, fmuPorts, stopTime, ownership, componentFmus });
}

// The .ssp of `document`: { bytes, plan }. `build` options go to generateFmuPackage for each Konjugate part and each component's FMU
// (compiler, targets, zig, signal, onProgress); `onPart({ step, count, name })` says which part is being built. `componentFmus` is the
// option Components as their own FMUs; `project` (Include the Konjugate project) the project's .kjt and its record, as
// src/sspIncludedProject.mjs withIncludedProject takes them. Throws with the plan's first problem when it has any (the window checks
// first, so this is a bug or a race when a person meets it).
export async function buildSspExport(document, { fmuDirectory, engineOptions, name = 'Model', sspVersion = '2.0', fmiVersion = '2.0', stopTime = null, ownership = null, componentFmus = false, project = null, build = {}, onPart = () => {} } = {}) { // i18n-ignore: the SSP's model name when none is given, a name inside the package
    const plan = await checkSspExport(document, { fmuDirectory, name, sspVersion, fmiVersion, stopTime, ownership, componentFmus });
    if (plan.problems.length) {
        const error = new Error('The project cannot be exported as SSP.'); // i18n-ignore: the window says the problems from the plan
        error.problems = plan.problems;
        throw error;
    }
    const konjugateFmus = {};
    let step = 0;
    const parts = [...plan.konjugateParts, ...plan.componentParts];
    for (const part of parts) {
        step += 1;
        onPart({ step, count: parts.length, name: part.modelName });
        konjugateFmus[part.path] = new Uint8Array(await generateFmuPackage(part.document, {
            modelName: part.modelName, engineOptions, fmiVersion: plan.fmiVersion, fmuInterface: part.fmuInterface,
            stopTime: plan.runConfiguration?.targetTime ?? null, ...build
        }));
    }
    const fmuBytes = {};
    for (const file of plan.fmuFiles) {
        const archive = await installedFmuArchive(fmuDirectory, file.fmuId, file.fmuVersion);
        if (!archive) {
            const error = new Error(`${file.name} is not in the library.`); // i18n-ignore: replaced by the window's own words (problems)
            error.problems = [{ key: 'sspExport.problem.fmuMissing', values: { name: file.name } }];
            throw error;
        }
        // The FMU the project names by its SHA-256 is the one copied: a library FMU of the same id and version but other bytes is
        // refused by name rather than packed in its place.
        const bytes = new Uint8Array(archive.buffer);
        if (file.sha256 && createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
            const error = new Error(`${file.name} in the library is not the FMU the project uses.`); // i18n-ignore: replaced by the window's own words (problems)
            error.problems = [{ key: 'sspExport.problem.fmuDiffers', values: { name: file.name } }];
            throw error;
        }
        fmuBytes[file.path] = bytes;
    }
    return { bytes: assembleSspPackage(plan, { konjugateFmus, fmuBytes, readme: sspReadme(plan, { project: Boolean(project) }), project }), plan };
}
