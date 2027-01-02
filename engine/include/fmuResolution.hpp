/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// FMUs resolved by the engine (docs/proposals/engineCommandLine.md, stage 5, recommendation 6). A node whose implementation names an FMU
// (`kind: "fmi"`, docs/projectSchema.md) is turned into the C++ program that runs it, as the app's src/fmiResolver.mjs turned it before: the
// FMU's modelDescription.xml read, the binary for this computer chosen by its own header, a build from its sources used where it has none,
// and the generated glue (konjugate/fmiImportedNode.hpp for Co-Simulation, konjugate/fmiModelExchangeNode.hpp for Model Exchange) given as
// the program's source, the same text byte for byte, so a run gives the numbers it gave and reuses the programs already built.
//
// Where an FMU is found: an FMU the project keeps (container version 2) is unpacked into the cache by its archive's SHA-256, once, and
// checked before every use (every file there with the size it was unpacked with: a copy damaged by accident is unpacked again; the cache is
// trusted as the user's own, like the library); one it links is read from the library, which is never written. A build from sources is looked for among the
// app's builds in the library and the engine's own in the cache; a new one is made only when asked (`--build-fmus`), into the cache.
// `--no-fmus` refuses any project with an FMU node, switched off or not. Each refusal is a CodedError whose code (fmuNotInstalled, fmuNeedsBuild, ...) the command line
// writes as FMU_NOT_INSTALLED and the rest, and the app says in the person's language.
//
// The web edition's engine is built without any of this (FMI is compiled out of the WebAssembly build): there a node that needs its FMU is
// refused by name (fmuUnavailable).

#include "jsonText.hpp"
#include "projectContainer.hpp"
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate::fmu {

struct FmuContext {
    // Installed FMUs (fmus/<guid>/<version>/) and the app's builds (fmuBuilds/), read and never written; empty for none.
    std::filesystem::path library;
    // Kept FMUs unpacked (fmus/<archive SHA-256>/) and the engine's own builds (fmuBuilds/); empty for none.
    std::filesystem::path cache;
    // Konjugate's toolchains, where the compiler for a build may come from.
    std::filesystem::path toolchains;
    // The FMUs the project keeps (its attachments), by SHA-256; none for a document given without them.
    const std::vector<ProjectAttachment>* attachments = nullptr;
    bool noFmus = false;
    bool buildFmus = false;
};

// The names a DocumentStep looks for before resolving (documentPreparation.hpp): the kind, and the requirements resolving takes off.
const std::vector<std::string_view>& fmuResolutionNames();

// Resolves the document's FMU nodes in place (throws CodedError for one that cannot run); whether anything changed.
bool resolveFmus(jsonText::Value& document, const FmuContext& context);

// An FMU refusal's code as the command line writes it (fmuNotInstalled: FMU_NOT_INSTALLED); empty for a code that is not one.
std::string fmuRefusalCode(const std::string& code);

// `resolveFmus <model.json | project.kjt> --output <file.json> [--library <dir>] [--cache <dir>] [--no-fmus] [--build-fmus]`: the model with its
// FMU nodes resolved as a run resolves them and nothing else done to it, as JSON.stringify writes it, or the refusal (`CODE: message` on
// stderr, exit status 3). For the checks that hold the engine's resolver to the app's (tests/fmiResolver.test.mjs, tests/engine/
// fmuResolution.mjs). Exits.
[[noreturn]] void resolveFmusCommand(int argc, char** argv);

// `describeFmu <file.fmu | installed FMU folder> [--report <file.json>] [--library <dir>] [--cache <dir>]`: what the app's FMU cards show
// (ports, About this FMU, how it runs here), as JSON on stdout or in the report. Exits.
[[noreturn]] void describeFmuCommand(int argc, char** argv);

// `buildFmu <installed FMU folder> [--interface coSimulation|modelExchange] [--compiler <C compiler>] [--rebuild] [--prefer] [--confirmed]
// [--progress] [--report <file.json>] [--library <dir>] [--toolchains <dir>] [--cache <dir>]`: the FMU built from its sources for this
// computer, as the app's Build button builds it (docs/engineCli.md), into the library's fmuBuilds beside it when it is installed there, else
// the cache's; `{ status, ... }` as JSON on stdout or in the report. Exits.
[[noreturn]] void buildFmuCommand(int argc, char** argv);

}
