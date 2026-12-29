/* Copyright © 2026 Zenin Easa Panthakkalakath */

// The hand-authored FMI 2.0 Model Exchange FMU Lag (../fmi2LagModelExchangeFixture.cpp), compiled here with a plain compiler invocation and
// installed, for tests/engine/fmiModelExchangeImport.mjs and tests/engine/fmiModelExchangeEvents.mjs. Its fixed parameters (never, by
// default): stopAt asks for a time event there and ends the simulation at it (terminateSimulation); staleEventAt keeps reporting that time,
// past, as its next event; stepEventAt asks for a step event at the first completed step from then and halves x there.

import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { binaryDirectoryCandidates } from '../../../../src/fmiBinary.mjs';
import { libraryExtension } from '../../../../src/fmiExport.mjs';
import { describeInstalledFmuPorts } from '../../../../src/fmiResolver.mjs';
import { installFmuArchive } from '../../../../src/fmuPackage.mjs';

const lagToken = '{konjugate-lag-model-exchange-fixture}';
const lagIdentifier = 'fmi2LagModelExchangeFixture';
const lagDescriptionWith = ({ chatter = false } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<fmiModelDescription fmiVersion="2.0" modelName="Lag" guid="${lagToken}" numberOfEventIndicators="${chatter ? 1 : 0}">
  <ModelExchange modelIdentifier="${lagIdentifier}" canGetAndSetFMUstate="true" canSerializeFMUstate="true"/>
  <ModelVariables>
    <ScalarVariable name="x" valueReference="0" causality="output" variability="continuous" initial="exact"><Real start="1"/></ScalarVariable>
    <ScalarVariable name="der(x)" valueReference="1" causality="local" variability="continuous"><Real derivative="1"/></ScalarVariable>
    <ScalarVariable name="y" valueReference="2" causality="output" variability="continuous"><Real/></ScalarVariable>
    <ScalarVariable name="u" valueReference="3" causality="input" variability="continuous"><Real start="0"/></ScalarVariable>
    <ScalarVariable name="k" valueReference="4" causality="parameter" variability="tunable"><Real start="1"/></ScalarVariable>
    <ScalarVariable name="c" valueReference="5" causality="parameter" variability="fixed"><Real start="3"/></ScalarVariable>
    <ScalarVariable name="steps" valueReference="6" causality="output" variability="continuous"><Real/></ScalarVariable>
    <ScalarVariable name="failAfter" valueReference="7" causality="parameter" variability="fixed"><Real start="1e300"/></ScalarVariable>
    <ScalarVariable name="n" valueReference="8" causality="parameter" variability="fixed"><Integer start="0"/></ScalarVariable>
    <ScalarVariable name="stopAt" valueReference="9" causality="parameter" variability="fixed"><Real start="1e300"/></ScalarVariable>
    <ScalarVariable name="staleEventAt" valueReference="10" causality="parameter" variability="fixed"><Real start="1e300"/></ScalarVariable>
    <ScalarVariable name="stepEventAt" valueReference="11" causality="parameter" variability="fixed"><Real start="1e300"/></ScalarVariable>${chatter ? `
    <ScalarVariable name="chatterFrequency" valueReference="12" causality="parameter" variability="fixed"><Real start="0"/></ScalarVariable>
    <ScalarVariable name="eventsSeen" valueReference="13" causality="output" variability="discrete"><Real/></ScalarVariable>` : ''}
  </ModelVariables>
  <ModelStructure>
    <Outputs>
      <Unknown index="1"/>
      <Unknown index="3" dependencies="1 4" dependenciesKind="fixed fixed"/>
      <Unknown index="7" dependencies=""/>${chatter ? `
      <Unknown index="14" dependencies=""/>` : ''}
    </Outputs>
    <Derivatives><Unknown index="2" dependencies="1 4" dependenciesKind="fixed fixed"/></Derivatives>
    <InitialUnknowns>
      <Unknown index="2"/>
      <Unknown index="3"/>
      <Unknown index="7"/>${chatter ? `
      <Unknown index="14"/>` : ''}
    </InitialUnknowns>
  </ModelStructure>
</fmiModelDescription>
`;

function compileLag(outputPath) {
    const source = join(import.meta.dirname, '..', 'fmi2LagModelExchangeFixture.cpp');
    const include = `-I${join(import.meta.dirname, '..', '..', '..', '..', 'engine', 'include', 'fmiStandard')}`;
    if (process.platform === 'win32') {
        execFileSync('cl.exe', ['/std:c++20', '/EHsc', '/nologo', include, '/LD', source, `/Fe${outputPath}`], { stdio: 'inherit' });
        return;
    }
    const args = ['-std=c++20', '-O1', '-fPIC', include, '-shared', source, '-o', outputPath];
    if (process.platform === 'darwin') args.push('-mmacosx-version-min=11.0');
    execFileSync('c++', args, { stdio: 'inherit' });
}

// Compiles Lag into `directory` and installs it into `packages`: { installed, ports }, as the card's fmuNode helper takes it. With
// { chatter: true }, the description gives it its event indicator, chatterFrequency and eventsSeen, installed as version 1.0.1.
export async function installLagFmu(packages, directory, { chatter = false } = {}) {
    const libraryPath = join(directory, `${lagIdentifier}${libraryExtension()}`);
    compileLag(libraryPath);
    const archive = zipSync({
        'modelDescription.xml': new TextEncoder().encode(lagDescriptionWith({ chatter })),
        [`binaries/${binaryDirectoryCandidates('2.0')[0]}/${lagIdentifier}${libraryExtension()}`]: new Uint8Array(await readFile(libraryPath))
    }, { level: 0 });
    const installed = await installFmuArchive(Buffer.from(archive), { directory: packages, version: chatter ? '1.0.1' : '1.0.0', overwrite: true });
    const ports = await describeInstalledFmuPorts(packages, installed.guid, installed.version);
    return { installed, ports };
}
