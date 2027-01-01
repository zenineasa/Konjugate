/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// Installed plugins found by the engine (docs/proposals/engineCommandLine.md, stage 3; docs/proposals/solverPlugins.md): a part whose
// implementation names a plugin's provider (`kind: "plugin"`, docs/projectSchema.md) is given that provider's program from the library,
// as the app's src/pluginResolver.mjs gave it before: the plugin's entry file by its path (`sourceIsEntryPath`), its runtime as the
// implementation's kind, and, for a node's own program, its settings with defaults filled in and files and folders found (the project's
// folder first). A part whose fitted version is in use runs as its equations and needs no plugin. Any other implementation that says its
// source is a file has the mark taken away: only a plugin's entry is read from a file. A plugin that cannot be used stops the run with a
// code (CodedError: pluginNotInstalled, pluginDisabled, ...) and the app's words for it.

#include "jsonText.hpp"
#include "messageArguments.hpp"
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>

namespace konjugate {

struct PluginLibrary {
    // The installed packages' folder (plugins/<id>/<version>/, extensionState.json); empty when there is none.
    std::filesystem::path directory;
    // The project's folder, where a node's file and folder settings are looked for first; empty for none.
    std::filesystem::path projectDirectory;
    // The Konjugate this engine belongs to, which a plugin's minimumKonjugateVersion is compared with.
    std::string konjugateVersion;
};

// Whether a model's text may hold anything resolving changes (a plugin reference, or a source said to be a file), so the common model is
// not parsed for it.
bool mayNeedPluginResolution(std::string_view json);

// The same names, for a DocumentStep (documentPreparation.hpp) to look for in the preparation's own pass.
const std::vector<std::string_view>& pluginResolutionNames();

// Resolves the document's plugin references in place (throws CodedError for one that cannot be used); whether anything changed.
bool resolvePlugins(jsonText::Value& document, const PluginLibrary& library);

// A plugin refusal's code as the command line writes it (pluginNotInstalled: PLUGIN_NOT_INSTALLED); empty for a code that is not one.
std::string pluginRefusalCode(const std::string& code);

// A coded error for the app, which says it in the person's language: {"code":"pluginNotInstalled","values":{"plugin":…,"version":…}}.
std::string pluginRefusalJson(const MessageCode& error);

}
