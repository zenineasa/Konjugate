/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// Konjugate's toolchains found and made ready by the engine (docs/proposals/engineCommandLine.md, stage 3; docs/proposals/
// oneCompilerEveryPlatform.md): Zig, the C and C++ compiler programs and FMUs are built with, and Python, with Konjugate's own environment
// beside it. What the app's src/packedToolchains.mjs, src/appToolchains.mjs, src/konjugateCompiler.mjs and src/pythonToolchain.mjs did
// before a run, the engine does now, in the same folders, so what one unpacks the other uses:
//   - found ready in the toolchains folder (<name>-<version>-<platform>-<sha256 of its archive, 12 digits>, with its verified marker);
//   - else unpacked there from this installation's packed archive (resources/toolchains, beside the engine), checked against its
//     descriptor (size, SHA-256), every file against the manifest packed with it, and put in place only then; or downloaded again from
//     the release's assets when the packed one is damaged;
//   - or used in place where an installation carries it unpacked (the strict snap);
//   - or installed by `konjugate toolchains install`, which downloads the release's archives and checks them against the release's signed
//     manifest (update-manifest.json and its ECDSA P-521 and ML-DSA-87 signatures, the release keys the app carries).
// Which compiler and Python a run uses is the app's rule (Settings › Providers): the one named, else Konjugate's when there is one, else
// this computer's.

#include "runFolders.hpp"
#include <boost/property_tree/ptree.hpp>
#include <filesystem>
#include <string>
#include <string_view>

namespace konjugate::toolchains {

// This computer as the packed archives name it: darwin-arm64, linux-x64, win32-x64, ...
std::string platformKey();

// What a model or a command needs of the toolchains.
struct Needs {
    bool cpp = false;                  // it builds C++ (a program, or an FMU's generated driver)
    bool python = false;               // it may run Python
    bool inProcessNodeProvider = false; // a node runs a C++ program, which only runs in process
};

// What a model needs: C++ when any object says kind "cpp" with a source (src/engineAdapter.mjs documentCompilesCpp), Python when its text
// says "python" anywhere, in process when a node's own program is C++.
Needs needsOf(const boost::property_tree::ptree& document, bool mentionsPython);

// Whether a text holds a word (a model of 30 MB in a few milliseconds).
bool textNames(std::string_view text, std::string_view word);

// needsOf for a document read from `text`: the document walked only when the text says "cpp" at all.
Needs needsOfText(const boost::property_tree::ptree& document, std::string_view text);

// Completes a run's `providers` (a run configuration's, or a program command's) as the app completed them (buildProvidersConfiguration,
// withCompilerReady, preparePython): the engine's SDK, the build folder in the cache, and, when `choose` (the portable commands, or
// `providers.toolchainSettings` given: the app's Settings › Providers, src/providerToolchainStore.mjs), the execution mode and the compiler
// and Python by the app's rule, Konjugate's made ready first when it is the one and the work needs it. Without `choose`, what the
// providers name is used as before (the compiler KONJUGATE_CXX or the computer's, python3).
void completeProviders(boost::property_tree::ptree& providers, const RunFolders& folders, const Needs& needs, bool choose);

// The C++ compiler a portable command builds with (Konjugate's own when it is ready, else the computer's, by the app's rule): what an FMU's
// build from its sources takes its C driver from (--build-fmus). Empty when there is none.
std::string chosenCppCompiler(const RunFolders& folders);

// The C++ compiler set in Settings › Providers, or Konjugate's own when it is the one chosen, as the app passes it to an FMU's build from
// its sources (the C driver beside it builds it); empty when the build looks for this computer's own C compiler.
std::string settingsCppCompiler(const RunFolders& folders);

// `konjugate toolchains install [--python] [--zig] [--toolchains <dir>]`: the release's archives for this computer, downloaded, checked
// against its signed manifest and unpacked into the toolchains folder. Never returns.
[[noreturn]] void installCommand(int argc, char** argv);

}
