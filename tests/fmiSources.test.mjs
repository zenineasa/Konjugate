/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// An FMU's C++ sources (docs/proposals/oneCompilerEveryPlatform.md, Part C1, recommendation 14): what an export with "Include its C++
// sources" writes under sources/, the FMI 2.0 description listing them, the README, the merge keeping them, and Konjugate's own importer
// recognising them and building them with the C++ driver and the flags their binary was built with. Building them for real, with this
// computer's compiler and with Zig, is tests/engine/fmuSourcesExport.mjs.

import assert from 'node:assert/strict';
import test from 'node:test';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { buildDescriptionXml, describeFmu, fmuSourceEntries, mergeFmuPackages, sourcesReadme } from '../src/fmiExport.mjs';
import { exporterRecipe } from '../src/fmuRecipes.mjs';
import { recogniseExporter } from '../src/fmuBuildInformation.mjs';
import { cxxDriverFor, fmuSourceBuildPlan } from './engine/fixtures/fmuSourceBuildReference.mjs';
import { executionProjectDocument } from '../src/subsystems.mjs';
import { document as fixtureDocument } from './engine/fixtures/fmuFidelityFixture.mjs';

const decode = (bytes) => new TextDecoder().decode(bytes);

test('the sources an FMU carries: the model, the glue, the one header they include, a build description and a README, for no platform', () => {
    for (const fmiVersion of ['2.0', '3.0']) {
        const glue = fmiVersion === '3.0' ? 'fmi3Glue.cpp' : 'fmiGlue.cpp';
        const entries = fmuSourceEntries({ modelIdentifier: 'Tank', fmiVersion, source: 'model', glueSource: 'glue', simulationModelHeader: 'header' });
        assert.deepEqual(Object.keys(entries).sort(), ['sources/README.txt', 'sources/buildDescription.xml', `sources/${glue}`, 'sources/konjugate/simulationModel.hpp', 'sources/model.cpp']);
        assert.equal(decode(entries['sources/model.cpp']), 'model');
        assert.equal(decode(entries[`sources/${glue}`]), 'glue');
        // One build configuration for every platform, C++20, the two files, sources/ itself as the include folder, no compiler options.
        const description = decode(entries['sources/buildDescription.xml']);
        assert.match(description, /<fmiBuildDescription fmiVersion="3\.0">\s*<BuildConfiguration modelIdentifier="Tank">\s*<SourceFileSet language="C\+\+20">/);
        assert.match(description, new RegExp(`<SourceFile name="model\\.cpp"/>\\s*<SourceFile name="${glue.replace('.', '\\.')}"/>\\s*<IncludeDirectory name="\\."/>`));
        assert.doesNotMatch(description, /platform=|compilerOptions|compiler=/);
        assert.equal(description, buildDescriptionXml('Tank', fmiVersion));
    }
});

test('the README gives the exact commands for each compiler, keeps the plain names, and says whose each file is', () => {
    const readme = sourcesReadme({ modelIdentifier: 'Tank', fmiVersion: '3.0', ownership: { owner: 'Ada', copyright: 'Copyright © 2026 Ada', license: { id: 'MIT' } } });
    assert.match(readme, /c\+\+ -std=c\+\+20 -O1 -ffp-contract=off -shared -fPIC -DFMI3_OVERRIDE_FUNCTION_PREFIX -I<FMI 3\.0 headers> -I\. model\.cpp fmi3Glue\.cpp -o Tank\.so/);
    assert.match(readme, /cl \/std:c\+\+20 \/O1 \/EHsc \/LD \/DFMI3_OVERRIDE_FUNCTION_PREFIX \/I<FMI 3\.0 headers> \/I\. model\.cpp fmi3Glue\.cpp \/FeTank\.dll/);
    assert.match(readme, /zig c\+\+ -std=c\+\+20 -O1 -ffp-contract=off/);
    assert.match(readme, /on a Mac use clang\+\+ with -ffp-contract=on in place of -ffp-contract=off/);
    assert.match(readme, /FMI3_FUNCTION_PREFIX=Tank_/);
    assert.match(readme, /Mozilla Public License 2\.0/);
    assert.match(readme, /is its author's: Copyright © 2026 Ada, licence: MIT\./);
    assert.match(sourcesReadme({ modelIdentifier: 'Tank', fmiVersion: '2.0' }), /fmiGlue\.cpp[\s\S]*under the terms its author gives\./);
    assert.doesNotMatch(readme, /CMake/);
});

test('an FMI 2.0 description lists the sources only when the FMU carries them, and the model\'s identity is the same either way', () => {
    const model = executionProjectDocument(fixtureDocument);
    const without = describeFmu(model, 'Fixture', { fmiVersion: '2.0' });
    const withSources = describeFmu(model, 'Fixture', { fmiVersion: '2.0', includeSources: true });
    assert.doesNotMatch(without.xml, /SourceFiles/);
    assert.match(withSources.xml, /canSerializeFMUstate="(true|false)" providesDirectionalDerivative="false">\s*<SourceFiles>\s*<File name="model\.cpp"\/>\s*<File name="fmiGlue\.cpp"\/>\s*<\/SourceFiles>\s*<\/CoSimulation>/);
    assert.equal(withSources.source, without.source);
    assert.equal(/guid="([^"]+)"/.exec(withSources.xml)[1], /guid="([^"]+)"/.exec(without.xml)[1]);
    // FMI 3.0 lists them in sources/buildDescription.xml alone.
    assert.equal(describeFmu(model, 'Fixture', { fmiVersion: '3.0', includeSources: true }).xml, describeFmu(model, 'Fixture', { fmiVersion: '3.0' }).xml);
});

test('merging platform FMUs keeps their sources, which must be the same in each', () => {
    const fmu = (binary, sources) => zipSync({
        'modelDescription.xml': strToU8('<fmiModelDescription guid="g"></fmiModelDescription>'),
        ...binary,
        ...Object.fromEntries(Object.entries(sources).map(([path, text]) => [path, strToU8(text)]))
    }, { level: 0 });
    const sources = { 'sources/model.cpp': 'model', 'sources/buildDescription.xml': 'description' };
    const merged = unzipSync(mergeFmuPackages([
        { name: 'mac.fmu', data: fmu({ 'binaries/darwin64/m.dylib': strToU8('mac') }, sources) },
        { name: 'win.fmu', data: fmu({ 'binaries/win64/m.dll': strToU8('win') }, sources) }
    ]));
    assert.equal(decode(merged['sources/model.cpp']), 'model');
    assert.equal(decode(merged['sources/buildDescription.xml']), 'description');
    assert.throws(() => mergeFmuPackages([
        { name: 'mac.fmu', data: fmu({ 'binaries/darwin64/m.dylib': strToU8('mac') }, sources) },
        { name: 'win.fmu', data: fmu({ 'binaries/win64/m.dll': strToU8('win') }, { ...sources, 'sources/model.cpp': 'another model' }) }
    ]), (error) => error.key === 'fmiExport.sameFileDiffers' && error.values.path === 'sources/model.cpp');
});

test('Konjugate\'s importer recognises its own FMUs and builds their C++ with the C++ driver and the flags their binary was built with', () => {
    assert.deepEqual(['/usr/bin/clang', 'gcc', 'x86_64-linux-gnu-gcc-12', 'cc', 'clang-18', '/opt/zig/zig', 'cl.exe', 'tcc'].map(cxxDriverFor),
        ['/usr/bin/clang++', 'g++', 'x86_64-linux-gnu-g++-12', 'c++', 'clang++-18', '/opt/zig/zig', 'cl.exe', null]);
    const names = ['sources/model.cpp', 'sources/fmi3Glue.cpp', 'sources/konjugate/simulationModel.hpp'];
    const exporter = recogniseExporter({ generationTool: 'Konjugate' }, names);
    assert.equal(exporter?.id, 'konjugate');
    assert.equal(recogniseExporter({ generationTool: 'Konjugate' }, ['sources/model.cpp']), null, 'Its header is part of what makes it one.');
    // Multiply-adds contracted as Konjugate's engine for the platform is built: never on Linux or Windows, within an expression on macOS.
    const { recipe } = exporterRecipe(exporter, { platform: 'linux' });
    assert.deepEqual(exporterRecipe(exporter, { platform: 'win32' }).recipe.compilerOptions.clang, ['-O1', '-ffp-contract=off']);
    assert.deepEqual(exporterRecipe(exporter, { platform: 'darwin' }).recipe.compilerOptions.clang, ['-O1', '-ffp-contract=on']);
    const build = { configuration: { sourceFileSets: [{ language: 'C++20', sourceFiles: ['model.cpp', 'fmi3Glue.cpp'], definitions: [], includeDirectories: ['.'] }] }, problems: [] };
    const planned = (compilerFamily) => fmuSourceBuildPlan(build, { fmiVersion: '3.0', sourceRoot: '/s', headersDirectory: '/h', objectDirectory: '/o', output: '/l', compilerFamily, recipe }).plan.sets[0];
    assert.deepEqual(planned('clang').compilerOptions, ['-O1', '-ffp-contract=off']);
    assert.deepEqual(planned('gcc').compilerOptions, ['-O1', '-ffp-contract=off']);
    assert.deepEqual(planned('msvc').compilerOptions, ['/O1']);
    assert.equal(planned('clang').language, 'c++');
    assert.ok(planned('clang').definitions.includes('FMI3_OVERRIDE_FUNCTION_PREFIX'));
});
