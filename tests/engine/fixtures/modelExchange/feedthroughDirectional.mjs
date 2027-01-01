// Copyright © 2026-2027 Zenin Easa Panthakkalakath

// The Reference FMU Feedthrough (FMI 3.0) given directional derivatives, for tests/engine/fmiModelExchangeJacobians.mjs: an FMU in Model
// Exchange whose continuous ports are Float32 as well as Float64, which the standard's fmi3GetDirectionalDerivative takes alike. Its own
// sources (the Reference FMUs ship them) with getPartialDerivative added -- each continuous output by its continuous input, 1 -- and
// GET_PARTIAL_DERIVATIVE defined, its description saying providesDirectionalDerivatives, its binaries left out and built here as a
// source-only FMU is (src/fmuBuilds.mjs), installed as version 0.0.42-directional.

import { join } from 'node:path';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describeInstalledFmuPorts } from '../../../../src/fmuDescription.mjs';
import { buildInstalledFmu } from '../../../../src/fmuBuilds.mjs';
import { installFmuArchive } from '../../../../src/fmuPackage.mjs';
import { findCCompiler } from '../../../../src/fmuSourceBuild.mjs';
import { referenceFmuArchive } from '../referenceFmuFidelity.mjs';

const root = join(import.meta.dirname, '..', '..', '..', '..');
const partialDerivative = `
Status getPartialDerivative(ModelInstance *comp, ValueReference unknown, ValueReference known, double *partialDerivative) {
    UNUSED(comp);
    *partialDerivative = (unknown == vr_Float32_continuous_output && known == vr_Float32_continuous_input)
        || (unknown == vr_Float64_continuous_output && known == vr_Float64_continuous_input) ? 1 : 0;
    return OK;
}
`;

// Installs it into `packages` and builds it: { installed, ports }, as the card's fmuNode helper takes it; { message } when no C compiler is
// found here.
export async function installDirectionalFeedthrough(packages) {
    const files = unzipSync(await referenceFmuArchive('3.0', 'Feedthrough'));
    const kept = Object.fromEntries(Object.entries(files).filter(([entry]) => !entry.startsWith('binaries/')));
    const patch = (entry, change) => {
        const text = strFromU8(kept[entry]);
        const changed = change(text);
        if (changed === text) throw new Error(`Feedthrough's ${entry} did not take the change.`);
        kept[entry] = strToU8(changed);
    };
    patch('sources/config.h', (text) => text.replace('#define EVENT_UPDATE', '#define EVENT_UPDATE\n\n#define GET_PARTIAL_DERIVATIVE'));
    patch('sources/model.c', (text) => text + partialDerivative);
    patch('modelDescription.xml', (text) => text.replace('<ModelExchange\n    modelIdentifier="Feedthrough"', '<ModelExchange\n    modelIdentifier="Feedthrough"\n    providesDirectionalDerivatives="true"'));
    const installed = await installFmuArchive(Buffer.from(zipSync(kept)), { directory: packages, version: '0.0.42-directional', overwrite: true });
    const compiler = await findCCompiler();
    if (compiler.message) return { message: compiler.message };
    const outcome = await buildInstalledFmu({
        fmuDirectory: packages, guid: installed.guid, version: installed.version, compiler, sdkPath: join(root, 'engine'), fmuInterface: 'modelExchange',
        engine: join(root, 'out', 'engine', process.platform === 'win32' ? 'konjugateEngine.exe' : 'konjugateEngine')
    });
    if (!['built', 'cached'].includes(outcome.status)) throw new Error(`Building Feedthrough with directional derivatives failed: ${outcome.message ?? outcome.status}\n${outcome.log ?? ''}`);
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    return { installed, ports };
}
