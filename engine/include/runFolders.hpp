/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// The folders a run reads and writes besides the project (docs/proposals/engineCommandLine.md, "Folders"; stage 3):
//   library     installed plugins and FMUs, read and never written (the app installs, updates and checks signatures);
//   toolchains  Konjugate's unpacked Zig and Python, and Konjugate's Python environment (toolchains.cpp);
//   cache       compiled programs (and, from stage 5, unpacked FMUs and their builds); never the person's library.
// Each has a per-user default the app shares: the app's own data folder's packages/, toolchains/ and cache/, so what one unpacks or
// builds the other does not again. `--library`, `--toolchains` and `--cache` name others; the app's launcher passes its own.

#include <filesystem>
#include <string>

namespace konjugate {

struct RunFolders {
    std::filesystem::path library;
    std::filesystem::path toolchains;
    std::filesystem::path cache;
};

// The app's data folder, as Electron names it for "konjugate" (app.getPath('userData')): ~/Library/Application Support/konjugate on macOS,
// %APPDATA%\konjugate on Windows, $XDG_CONFIG_HOME/konjugate (else ~/.config/konjugate) elsewhere. Empty when no home folder is known.
std::filesystem::path defaultDataDirectory();

// The defaults, each under defaultDataDirectory().
RunFolders defaultRunFolders();

// The defaults with what the arguments name instead (`--library <dir>`, `--toolchains <dir>`, `--cache <dir>`, anywhere after the command).
RunFolders runFoldersFrom(int argc, char** argv);

// Whether `name` (without its dashes) is one of the three folder options.
bool isFolderOption(const std::string& name);

// This engine's executable, and the folder it is in (empty when it cannot be found).
std::filesystem::path executablePath();
std::filesystem::path executableDirectory();

// The engine's SDK, the folder holding include/konjugate and src/providerWorker.cpp, which programs are built against: beside the
// executable in an installation (resources/engine), else the checkout's engine/ (out/engine/../../engine). Empty when neither has it.
std::filesystem::path engineSdkDirectory();

// Where this installation keeps its packed toolchain archives and their descriptors: resources/toolchains beside resources/engine, or a
// checkout's out/packageResources/toolchains. Empty when neither exists.
std::filesystem::path packedToolchainsDirectory();

}
