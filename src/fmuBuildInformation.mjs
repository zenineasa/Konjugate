/* Copyright © 2026 Zenin Easa Panthakkalakath */

// What an FMU says about building it from its sources (docs/proposals/sourceFmuImport.md, stage 1): FMI 3.0's
// sources/buildDescription.xml (FMI 3.0.2 §2.4.10), which also takes precedence in an FMI 2.0.4 FMU (FMI 2.0.4 §2.3), else FMI 2.0's
// <CoSimulation><SourceFiles> or <ModelExchange><SourceFiles>. The build configuration for this computer is chosen as §2.4.10 says (the one whose platform tuple
// matches, else the single one without a platform), the exporter is recognised where Konjugate keeps a recipe for it (OpenModelica),
// and everything that would stop a build is said, by name, before anything is compiled: a <Library> (refused at first, decision 7), a
// path leaving sources/, a listed file the FMU does not carry, a language that is not C or C++. Nothing here reads a disk or runs
// anything: `names` are the FMU's archive entries, as inspectFmuArchive (src/fmuPackage.mjs) or an installed FMU's folder gives them.

import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { platformTuple } from './fmiBinary.mjs';
import { exporterRecipe } from './fmuRecipes.mjs';
import { joinList, t } from './i18n.mjs';

const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    parseAttributeValue: false,
    isArray: (name) => ['BuildConfiguration', 'SourceFileSet', 'SourceFile', 'PreprocessorDefinition', 'IncludeDirectory', 'Library', 'Option'].includes(name)
});

const text = (value) => (value === undefined || value === null ? null : String(value).trim() || null);
const list = (value) => (value === undefined || value === null ? [] : Array.isArray(value) ? value : [value]);
// The languages a source file set may name (FMI 3.0.2 §2.4.10.3: "C89", "C99", "C11", "C++11", …; "C" alone, no standard).
const languagePattern = /^(C|C89|C90|C99|C11|C17|C18|C23|C\+\+|C\+\+(98|03|11|14|17|20|23))$/;

export class FmuBuildDescriptionError extends Error {
    constructor(message) {
        super(message);
        this.name = 'FmuBuildDescriptionError';
    }
}

// sources/buildDescription.xml as data: `{ fmiVersion, configurations: [{ modelIdentifier, platform, description, sourceFileSets:
// [{ name, language, compiler, compilerOptions, sourceFiles, definitions: [{ name, value, optionValues }], includeDirectories }],
// libraries: [{ name, version, external, description }] }] }`. Throws FmuBuildDescriptionError when it is not that file.
export function parseBuildDescription(xmlText) {
    const validation = XMLValidator.validate(xmlText);
    if (validation !== true) throw new FmuBuildDescriptionError(t('fmuBuild.notXml', { reason: validation.err.msg }));
    const root = parser.parse(xmlText).fmiBuildDescription;
    if (!root) throw new FmuBuildDescriptionError(t('fmuBuild.noRoot'));
    return {
        fmiVersion: text(root['@_fmiVersion']),
        configurations: list(root.BuildConfiguration).map((configuration) => ({
            modelIdentifier: text(configuration['@_modelIdentifier']),
            platform: text(configuration['@_platform']),
            description: text(configuration['@_description']),
            sourceFileSets: list(configuration.SourceFileSet).map((set) => ({
                name: text(set['@_name']),
                language: text(set['@_language']),
                compiler: text(set['@_compiler']),
                compilerOptions: text(set['@_compilerOptions']),
                sourceFiles: list(set.SourceFile).map((file) => text(file?.['@_name'])).filter(Boolean),
                definitions: list(set.PreprocessorDefinition).map((definition) => ({
                    name: text(definition?.['@_name']), value: text(definition?.['@_value']),
                    optionValues: list(definition?.Option).map((option) => text(option?.['@_value'])).filter((value) => value !== null)
                })).filter((definition) => definition.name),
                includeDirectories: list(set.IncludeDirectory).map((directory) => text(directory?.['@_name'])).filter(Boolean)
            })),
            libraries: list(configuration.Library).map((library) => ({
                name: text(library['@_name']), version: text(library['@_version']), external: library['@_external'] === 'true', description: text(library['@_description'])
            }))
        }))
    };
}

// The configuration a computer of platform tuple `tuple` builds (FMI 3.0.2 §2.4.10.1): of those for the FMU's Co-Simulation
// modelIdentifier, the one for this platform, else the one for no platform in particular. `{ configuration }` or `{ problem }`.
export function chooseBuildConfiguration(configurations, modelIdentifier, tuple = platformTuple()) {
    const own = configurations.filter((configuration) => configuration.modelIdentifier === modelIdentifier);
    if (!own.length) {
        const others = [...new Set(configurations.map((configuration) => configuration.modelIdentifier).filter(Boolean))];
        return { problem: others.length ? t('fmuBuild.noConfigurationOthers', { model: modelIdentifier, others: joinList(others) }) : t('fmuBuild.noConfiguration', { model: modelIdentifier }) };
    }
    const forHere = own.find((configuration) => configuration.platform === tuple);
    if (forHere) return { configuration: forHere };
    const general = own.filter((configuration) => !configuration.platform);
    if (general.length === 1) return { configuration: general[0] };
    if (general.length > 1) return { problem: t('fmuBuild.severalGeneral', { count: String(general.length), model: modelIdentifier }) };
    return { problem: t('fmuBuild.otherPlatforms', { model: modelIdentifier, platforms: joinList(own.map((configuration) => configuration.platform)), tuple }) };
}

// A path inside sources/ as an FMU names it, refused when it would leave sources/ or is not a plain relative path (as archive paths
// are checked, src/fmuPackage.mjs).
function unsafePath(path) {
    return !path || path.includes('\\') || path.includes('\0') || path.startsWith('/') || /^[A-Za-z]:/.test(path)
        || path.split('/').some((segment) => segment === '..');
}

// The exporter Konjugate keeps a recipe for, when the FMU is one of its: OpenModelica, by its generationTool and the runtime it puts in
// sources/ (sources/simulation and sources/util), so another tool's FMU naming OpenModelica in its description is not taken for one;
// Konjugate itself, by its generationTool and the header its sources include (sources/konjugate/simulationModel.hpp, or
// sources/konjugate/modelExchangeModel.hpp for a Model Exchange FMU).
export function recogniseExporter(description, names) {
    const tool = String(description?.generationTool ?? '');
    if (tool === 'Konjugate' && (names.includes('sources/konjugate/simulationModel.hpp') || names.includes('sources/konjugate/modelExchangeModel.hpp'))) return { id: 'konjugate', name: 'Konjugate', version: '1' };
    const openModelica = /OpenModelica\b.*?(\d+\.\d+(?:\.\d+)?)/.exec(tool);
    if (openModelica && names.some((name) => name.startsWith('sources/simulation/')) && names.some((name) => name.startsWith('sources/util/'))) {
        return { id: 'openModelica', name: 'OpenModelica', version: openModelica[1] };
    }
    return null;
}

// The interfaces an FMU's build may be for, in the order tried: the one asked for (`fmuInterface`), else the one a node of it runs by
// default (Co-Simulation when it offers it), then the other. Each with its modelIdentifier and FMI 2.0's <SourceFiles> list
// (docs/proposals/modelExchange.md, stage 3: an FMU offering only Model Exchange lists them in <ModelExchange>).
function interfacesToBuild(description, fmuInterface) {
    const offered = [
        ...(description?.coSimulation || !description?.modelExchange ? [{ fmuInterface: 'coSimulation', modelIdentifier: description?.modelIdentifier, sourceFiles: description?.sourceFiles }] : []),
        ...(description?.modelExchange ? [{ fmuInterface: 'modelExchange', modelIdentifier: description.modelExchange.modelIdentifier ?? description.modelIdentifier, sourceFiles: description.modelExchange.sourceFiles }] : [])
    ];
    const asked = offered.findIndex((entry) => entry.fmuInterface === fmuInterface);
    return asked > 0 ? [offered[asked], ...offered.filter((_, index) => index !== asked)] : offered;
}

// What the FMU says about building it, for this computer: `{ from, fmuInterface, modelIdentifier, platform, configuration, sourceFileCount,
// language, exporter, problems }`, or null when it says nothing (no buildDescription.xml and no <SourceFiles>). `from` is
// "buildDescription" or "sourceFiles"; `fmuInterface` the interface whose modelIdentifier the build is for ("coSimulation" or
// "modelExchange": the one asked for, else Co-Simulation when the FMU offers it, else the other, taken instead when only the other says
// how to build it); `configuration` the source file sets and libraries to build (a <SourceFiles> list is one C set, sources/ its include
// directory); `problems` why it cannot be built, each a phrase that follows "Konjugate cannot build it: ".
// `cmakeListsText` is the FMU's sources/CMakeLists.txt as text, read for the one fact an exporter's recipe needs from it (stage 4).
export function fmuBuildInformation({ description, names, buildDescriptionXml = null, cmakeListsText = null, tuple = platformTuple(), fmuInterface = null }) {
    const inSources = new Set(names.filter((name) => name.startsWith('sources/')).map((name) => name.slice('sources/'.length)));
    const hasBuildDescription = buildDescriptionXml !== null && buildDescriptionXml !== undefined;
    const candidates = interfacesToBuild(description, fmuInterface);
    if (!hasBuildDescription && !candidates.some((entry) => entry.sourceFiles?.length)) return null;
    const problems = [];
    let chosenInterface = candidates[0];
    let configuration = null;
    let from = 'sourceFiles';
    if (hasBuildDescription) {
        from = 'buildDescription';
        try {
            const configurations = parseBuildDescription(buildDescriptionXml).configurations;
            // The first interface the description has a configuration for; when none has, the first one's problem is said.
            const tried = candidates.map((entry) => ({ entry, chosen: chooseBuildConfiguration(configurations, entry.modelIdentifier, tuple) }));
            const fitting = tried.find((item) => item.chosen.configuration) ?? tried[0];
            chosenInterface = fitting.entry;
            if (fitting.chosen.problem) problems.push(fitting.chosen.problem);
            configuration = fitting.chosen.configuration ?? null;
        } catch (error) {
            problems.push(t('fmuBuild.unreadable', { reason: error.message }));
        }
    } else {
        chosenInterface = candidates.find((entry) => entry.sourceFiles?.length);
        configuration = { modelIdentifier: chosenInterface.modelIdentifier, platform: null, sourceFileSets: [{ name: null, language: 'C', compiler: null, compilerOptions: null, sourceFiles: chosenInterface.sourceFiles, definitions: [], includeDirectories: [] }], libraries: [] };
    }
    const modelIdentifier = chosenInterface.modelIdentifier;
    if (configuration) {
        for (const library of configuration.libraries ?? []) {
            problems.push(t(library.external ? 'fmuBuild.externalLibrary' : 'fmuBuild.library', { name: library.name }));
        }
        const sets = configuration.sourceFileSets ?? [];
        if (!sets.some((set) => set.sourceFiles.length)) problems.push(t('fmuBuild.noSources'));
        for (const set of sets) {
            if (set.language && !languagePattern.test(set.language)) problems.push(t('fmuBuild.language', { language: set.language }));
            for (const file of set.sourceFiles) {
                if (unsafePath(file)) problems.push(t('fmuBuild.unsafeFile', { file }));
                else if (!inSources.has(file)) problems.push(t('fmuBuild.missingFile', { file }));
            }
            for (const directory of set.includeDirectories) {
                if (unsafePath(directory)) problems.push(t('fmuBuild.unsafeInclude', { directory }));
            }
        }
    }
    const sets = configuration?.sourceFileSets ?? [];
    const languages = new Set(sets.map((set) => (/^C\+\+/.test(set.language ?? '') ? 'C++' : 'C')));
    const exporter = recogniseExporter(description, names);
    // The exporter's recipe (src/fmuRecipes.mjs): what its sources need beyond the standard, or why they cannot be built here.
    const chosenRecipe = exporterRecipe(exporter, { cmakeListsText, platform: tuple.endsWith('-windows') ? 'win32' : tuple.endsWith('-darwin') ? 'darwin' : 'other' });
    if (chosenRecipe?.problem) problems.push(chosenRecipe.problem);
    return {
        from, fmuInterface: chosenInterface.fmuInterface, modelIdentifier, platform: tuple, configuration,
        sourceFileCount: sets.reduce((total, set) => total + set.sourceFiles.length, 0),
        language: languages.size === 1 ? [...languages][0] : 'C and C++',
        exporter,
        ...(chosenRecipe?.recipe ? { recipe: chosenRecipe.recipe } : {}),
        problems: [...new Set(problems)]
    };
}
