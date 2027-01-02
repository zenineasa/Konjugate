/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// The folders a run reads and writes besides the project (docs/proposals/engineCommandLine.md, "Folders"; stage 3):
//   library     installed plugins and FMUs, read and never written (the app installs, updates and checks signatures);
//   toolchains  Konjugate's unpacked Zig and Python, and Konjugate's Python environment (toolchains.cpp);
//   cache       compiled programs (and, from stage 5, unpacked FMUs and their builds), pruned by last use; never the person's library.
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

// A cache folder a run may trust: refused (std::runtime_error, saying why) when it is another user's, or one anyone may write in, where
// someone else could put a library this engine would load as a program's or an FMU's build. One a group may write in is trusted: that group
// shares it (docs/engineCli.md, Folders). Nothing is checked for a folder that is not there yet (this engine makes it), or on Windows.
void requireOwnCache(const std::filesystem::path& cache);

// Marks a folder in the cache as used now (its modification time), so pruneCache keeps it.
void markUsed(const std::filesystem::path& folder);

// Keeps the cache from growing without end, at most once a day (a stamp file in it): the program builds, unpacked FMUs and FMU builds not
// used for 30 days are removed, then the least recently used ones while they take more than 5 GB together, and what killed engines left
// half made (two days old). Cheap when it has been done today: one look at the stamp. Errors are ignored: a cache that cannot be pruned is used
// as it is.
void pruneCache(const std::filesystem::path& cache);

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
