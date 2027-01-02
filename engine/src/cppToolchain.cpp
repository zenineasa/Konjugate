/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

// Shared C++ compiler discovery and native-artifact build logic, extracted from
// providerRuntime.cpp's buildCppProvider() (a pure extraction -- same flags, same behavior) so a
// second caller (the buildSharedLibrary CLI command, used for FMU export) can build a native
// shared library without duplicating this platform-specific logic. providerRuntime.cpp's own
// build path now calls into this file too.

#include "cppToolchain.hpp"
#include "messageArguments.hpp"
#include "windowsCommandLine.hpp"

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdlib>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <map>
#include <mutex>
#include <stdexcept>
#include <system_error>
#include <vector>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
using ssize_t = intptr_t;
using pid_t = int;
#else
#include <poll.h>
#include <signal.h>
#include <sys/wait.h>
#include <unistd.h>
#endif

namespace konjugate::cppToolchain {

std::string resolveCompiler(const std::string& overrideCompiler) {
    if (!overrideCompiler.empty()) return overrideCompiler;
    // KONJUGATE_CXX names the compiler when the request names none: a developer's choice, or a CI job's (the coverage job points it at
    // Konjugate's own Zig, so what the engine builds during its checks is built as the app builds it with Zig).
    if (const char* named = std::getenv("KONJUGATE_CXX"); named != nullptr && *named != '\0') return named;
#ifdef __APPLE__
    std::string discovered;
    // Fixed, hardcoded command string; no user-controlled input reaches the shell here.
    if (FILE* pipe = ::popen("xcrun -find clang++ 2>/dev/null", "r")) { // NOLINT(bugprone-command-processor)
        std::array<char, 4096> buffer{};
        while (std::fgets(buffer.data(), static_cast<int>(buffer.size()), pipe)) discovered += buffer.data();
        ::pclose(pipe);
    }
    while (!discovered.empty() && (discovered.back() == '\n' || discovered.back() == '\r')) discovered.pop_back();
    if (!discovered.empty()) return discovered;
#endif
    return "c++";
}

bool isZigCompiler(const std::string& compiler) {
    std::string name = std::filesystem::path(compiler).filename().string();
    std::transform(name.begin(), name.end(), name.begin(), ::tolower);
    return name == "zig" || name == "zig.exe";
}

std::string zigHostTarget() {
#if defined(__aarch64__) || defined(_M_ARM64)
    const std::string architecture = "aarch64";
#else
    const std::string architecture = "x86_64";
#endif
#if defined(__APPLE__)
    return architecture + "-macos.11.0";
#elif defined(_WIN32)
    return architecture + "-windows-gnu";
#else
    return architecture + "-linux-gnu.2.28";
#endif
}

namespace {

#ifdef __APPLE__
// The xcrun-discovered toolchain clang++ (as opposed to the /usr/bin/c++ shim) does not
// locate the platform SDK on its own and needs an explicit sysroot to find <cstddef> etc.
std::string resolveAppleSdkSysroot() {
    std::string sdkPath;
    // Fixed, hardcoded command string; no user-controlled input reaches the shell here.
    if (FILE* pipe = ::popen("xcrun --show-sdk-path 2>/dev/null", "r")) { // NOLINT(bugprone-command-processor)
        std::array<char, 4096> buffer{};
        while (std::fgets(buffer.data(), static_cast<int>(buffer.size()), pipe)) sdkPath += buffer.data();
        ::pclose(pipe);
    }
    while (!sdkPath.empty() && (sdkPath.back() == '\n' || sdkPath.back() == '\r')) sdkPath.pop_back();
    return sdkPath;
}
#endif

struct CompilerRunResult {
    bool success = false;
    std::string diagnostics;
};

#ifdef _WIN32
// workingDirectory is where the compiler process runs: MSVC's cl.exe writes its intermediate .obj files
// into its working directory (there is no /Fo here), so inheriting the host process's directory breaks
// whenever that is not writable -- e.g. C:\Windows\System32 when launched from an MSIX package, or
// C:\Program Files\Konjugate from a shortcut.
CompilerRunResult runCppCompiler(const std::string& compilerPath, const std::vector<std::string>& arguments,
                                 const std::filesystem::path& workingDirectory) {
    const std::string commandLine = windowsCommandLine::commandLine(compilerPath, arguments);

    HANDLE hChildStd_OUT_Rd = NULL;
    HANDLE hChildStd_OUT_Wr = NULL;
    SECURITY_ATTRIBUTES saAttr;
    saAttr.nLength = sizeof(SECURITY_ATTRIBUTES);
    saAttr.bInheritHandle = TRUE;
    saAttr.lpSecurityDescriptor = NULL;

    if (!CreatePipe(&hChildStd_OUT_Rd, &hChildStd_OUT_Wr, &saAttr, 0)) {
        throw std::runtime_error("Failed to create pipe for the native build.");
    }

    if (!SetHandleInformation(hChildStd_OUT_Rd, HANDLE_FLAG_INHERIT, 0)) {
        CloseHandle(hChildStd_OUT_Rd);
        CloseHandle(hChildStd_OUT_Wr);
        throw std::runtime_error("Failed to set handle information for the native build.");
    }

    PROCESS_INFORMATION piProcInfo;
    STARTUPINFOW siStartInfo;
    ZeroMemory(&piProcInfo, sizeof(PROCESS_INFORMATION));
    ZeroMemory(&siStartInfo, sizeof(STARTUPINFOW));
    siStartInfo.cb = sizeof(STARTUPINFOW);
    siStartInfo.hStdError = hChildStd_OUT_Wr;
    siStartInfo.hStdOutput = hChildStd_OUT_Wr;
    siStartInfo.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    siStartInfo.dwFlags |= STARTF_USESTDHANDLES;

    // Wide, the command line from UTF-8 and the folder as the path holds it, so neither goes through a code page.
    std::wstring cmdLineBuf = windowsCommandLine::wide(commandLine);
    BOOL bSuccess = CreateProcessW(
        NULL,
        cmdLineBuf.data(),
        NULL,
        NULL,
        TRUE,
        0,
        NULL,
        workingDirectory.empty() ? NULL : workingDirectory.c_str(),
        &siStartInfo,
        &piProcInfo
    );

    CloseHandle(hChildStd_OUT_Wr);

    if (!bSuccess) {
        DWORD err = GetLastError();
        CloseHandle(hChildStd_OUT_Rd);
        if (err == ERROR_FILE_NOT_FOUND || err == ERROR_PATH_NOT_FOUND) {
            throw std::runtime_error("C++ compiler executable not found: \"" + compilerPath +
                "\". Please install a C++ compiler (MSVC cl.exe, MinGW g++, or Clang) or configure the toolchain path in Provider Toolchains.");
        }
        throw std::runtime_error("Failed to spawn the native build process: " + std::to_string(err));
    }

    std::string diagnostics;
    std::array<char, 4096> buffer{};
    DWORD bytesRead = 0;
    while (ReadFile(hChildStd_OUT_Rd, buffer.data(), static_cast<DWORD>(buffer.size()), &bytesRead, NULL) && bytesRead > 0) {
        diagnostics.append(buffer.data(), static_cast<std::size_t>(bytesRead));
    }
    CloseHandle(hChildStd_OUT_Rd);

    WaitForSingleObject(piProcInfo.hProcess, INFINITE);
    DWORD exitCode = 0;
    GetExitCodeProcess(piProcInfo.hProcess, &exitCode);

    CloseHandle(piProcInfo.hProcess);
    CloseHandle(piProcInfo.hThread);

    return {exitCode == 0, diagnostics};
}
#else
// The compiler runs in workingDirectory, as on Windows and as the builds from sources run (runLimited): gcc and clang write no
// intermediate files when compiling and linking in one step, but Zig 0.17.1 leaves an empty a.o where it runs for some commands
// (`zig c++ --version`), and nothing a build runs should write to the engine's own working folder. A compiler named by a relative
// path is made absolute first, since the change of folder would otherwise lose it; a bare name is still looked up on PATH.
CompilerRunResult runCppCompiler(const std::string& compilerPath, const std::vector<std::string>& arguments,
                                 const std::filesystem::path& workingDirectory) {
    const std::string program = compilerPath.find('/') != std::string::npos ? std::filesystem::absolute(compilerPath).string() : compilerPath;
    // Said by the child when the compiler cannot be started (a wrong path in Settings or KONJUGATE_CXX), with the system's reason after
    // it; made before the fork, so the child only prints it.
    const std::string notStarted = "Could not run the C++ compiler " + program;
    int errorPipe[2];
    if (::pipe(errorPipe) != 0) throw std::runtime_error("Failed to create a pipe for the native build.");

    const pid_t pid = ::fork();
    if (pid < 0) throw std::runtime_error("Failed to fork the native build process.");

    if (pid == 0) {
        ::dup2(errorPipe[1], STDERR_FILENO);
        ::dup2(errorPipe[1], STDOUT_FILENO);
        ::close(errorPipe[0]);
        ::close(errorPipe[1]);
        if (!workingDirectory.empty() && ::chdir(workingDirectory.c_str()) != 0) {
            std::perror("chdir failed for the native build");
            ::_exit(127);
        }
        std::vector<const char*> argv;
        argv.push_back(program.c_str());
        for (const auto& argument : arguments) argv.push_back(argument.c_str());
        argv.push_back(nullptr);
        ::execvp(program.c_str(), const_cast<char* const*>(argv.data()));
        std::perror(notStarted.c_str());
        ::_exit(127);
    }

    ::close(errorPipe[1]);
    std::string diagnostics;
    std::array<char, 4096> buffer{};
    for (;;) {
        const ssize_t bytesRead = ::read(errorPipe[0], buffer.data(), buffer.size());
        if (bytesRead > 0) diagnostics.append(buffer.data(), static_cast<std::size_t>(bytesRead));
        else if (bytesRead < 0 && errno == EINTR) continue;
        else break;
    }
    ::close(errorPipe[0]);

    // A signal arriving while waiting is waited through; a wait that fails otherwise is a failed run, never a status of 0.
    int status = 0;
    pid_t waited = -1;
    do waited = ::waitpid(pid, &status, 0);
    while (waited < 0 && errno == EINTR);
    return {waited == pid && WIFEXITED(status) && WEXITSTATUS(status) == 0, diagnostics};
}
#endif

#ifdef _WIN32
struct MsvcEnvironmentFlags {
    std::vector<std::string> includeFlags;
    std::vector<std::string> libpathFlags;
};

// A compiler named without a folder ("cl.exe", as a Developer Command Prompt puts it on PATH) found where Windows would run it from:
// the first PATH folder that has it. Empty when none does.
std::filesystem::path findOnPath(const std::string& name) {
    std::filesystem::path given(name);
    if (given.is_absolute() || given.has_parent_path()) return given;
    const char* path = std::getenv("PATH");
    if (!path) return {};
    std::string folders(path);
    std::size_t start = 0;
    while (start <= folders.size()) {
        const auto end = folders.find(';', start);
        const auto folder = folders.substr(start, end == std::string::npos ? std::string::npos : end - start);
        if (!folder.empty()) {
            for (const auto& candidate : {std::filesystem::path(folder) / given, std::filesystem::path(folder) / (name + ".exe")}) {
                std::error_code error;
                if (std::filesystem::is_regular_file(candidate, error)) return candidate;
            }
        }
        if (end == std::string::npos) break;
        start = end + 1;
    }
    return {};
}

// MSVC toolset folders (VC\Tools\MSVC\14.52.37025), newest first: numbers compared as numbers.
bool newerToolset(const std::filesystem::path& one, const std::filesystem::path& other) {
    const auto parts = [](const std::string& text) {
        std::vector<long> numbers;
        std::size_t start = 0;
        while (start < text.size()) {
            const auto end = text.find('.', start);
            try { numbers.push_back(std::stol(text.substr(start, end == std::string::npos ? std::string::npos : end - start))); } catch (...) { numbers.push_back(-1); }
            if (end == std::string::npos) break;
            start = end + 1;
        }
        return numbers;
    };
    return parts(one.filename().string()) > parts(other.filename().string());
}

// The headers and libraries of the toolset of the cl.exe that runs: found from where that cl.exe is (on PATH when it is named without a
// folder), else from the newest toolset installed. Taking the first toolset folder listed instead once gave Visual Studio 18's cl.exe
// the headers of an older toolset installed beside it (14.29's <format>, error C2440), on GitHub's Windows runners (2.1.3).
MsvcEnvironmentFlags getMsvcEnvironmentFlags(const std::string& compilerPath) {
    MsvcEnvironmentFlags result;
    std::vector<std::filesystem::path> includeDirs;
    std::vector<std::filesystem::path> libDirs;

    try {
        std::filesystem::path p = findOnPath(compilerPath);
        if (p.is_absolute() && std::filesystem::exists(p)) {
            auto msvcRoot = p.parent_path();
            for (int i = 0; i < 3 && msvcRoot.has_parent_path(); ++i) {
                msvcRoot = msvcRoot.parent_path();
            }
            auto inc = msvcRoot / "include";
            if (std::filesystem::exists(inc / "cstddef")) {
                includeDirs.push_back(inc);
            }
            auto lib = msvcRoot / "lib" / "x64";
            if (std::filesystem::exists(lib)) {
                libDirs.push_back(lib);
            }
        }
    } catch (...) {}

    if (includeDirs.empty() || libDirs.empty()) {
        const std::filesystem::path vsBases[] = {
            "C:\\Program Files\\Microsoft Visual Studio",
            "C:\\Program Files (x86)\\Microsoft Visual Studio"
        };
        for (const auto& vsBase : vsBases) {
            if (!std::filesystem::exists(vsBase)) continue;
            try {
                for (const auto& yearEntry : std::filesystem::directory_iterator(vsBase)) {
                    if (!yearEntry.is_directory()) continue;
                    for (const auto& edEntry : std::filesystem::directory_iterator(yearEntry.path())) {
                        if (!edEntry.is_directory()) continue;
                        auto msvcTools = edEntry.path() / "VC" / "Tools" / "MSVC";
                        if (std::filesystem::exists(msvcTools)) {
                            std::vector<std::filesystem::path> toolsets;
                            for (const auto& verEntry : std::filesystem::directory_iterator(msvcTools)) {
                                if (verEntry.is_directory()) toolsets.push_back(verEntry.path());
                            }
                            std::sort(toolsets.begin(), toolsets.end(), newerToolset);
                            for (const auto& toolset : toolsets) {
                                auto inc = toolset / "include";
                                auto lib = toolset / "lib" / "x64";
                                if (includeDirs.empty() && std::filesystem::exists(inc / "cstddef")) {
                                    includeDirs.push_back(inc);
                                }
                                if (libDirs.empty() && std::filesystem::exists(lib)) {
                                    libDirs.push_back(lib);
                                }
                                if (!includeDirs.empty() && !libDirs.empty()) break;
                            }
                        }
                        if (!includeDirs.empty() && !libDirs.empty()) break;
                    }
                    if (!includeDirs.empty() && !libDirs.empty()) break;
                }
            } catch (...) {}
            if (!includeDirs.empty() && !libDirs.empty()) break;
        }
    }

    const std::filesystem::path winKitsIncludeBases[] = {
        "C:\\Program Files (x86)\\Windows Kits\\10\\Include",
        "C:\\Program Files\\Windows Kits\\10\\Include"
    };
    for (const auto& winKitBase : winKitsIncludeBases) {
        if (!std::filesystem::exists(winKitBase)) continue;
        try {
            std::filesystem::path latestSdk;
            for (const auto& sdkEntry : std::filesystem::directory_iterator(winKitBase)) {
                if (sdkEntry.is_directory()) {
                    auto ucrt = sdkEntry.path() / "ucrt";
                    if (std::filesystem::exists(ucrt / "stdlib.h")) {
                        latestSdk = sdkEntry.path();
                    }
                }
            }
            if (!latestSdk.empty()) {
                if (std::filesystem::exists(latestSdk / "ucrt")) includeDirs.push_back(latestSdk / "ucrt");
                if (std::filesystem::exists(latestSdk / "um")) includeDirs.push_back(latestSdk / "um");
                if (std::filesystem::exists(latestSdk / "shared")) includeDirs.push_back(latestSdk / "shared");

                std::filesystem::path libBase = winKitBase.parent_path() / "Lib" / latestSdk.filename();
                if (std::filesystem::exists(libBase)) {
                    if (std::filesystem::exists(libBase / "ucrt" / "x64")) libDirs.push_back(libBase / "ucrt" / "x64");
                    if (std::filesystem::exists(libBase / "um" / "x64")) libDirs.push_back(libBase / "um" / "x64");
                }
                break;
            }
        } catch (...) {}
    }

    for (const auto& dir : includeDirs) {
        result.includeFlags.push_back("/I" + dir.string());
    }
    for (const auto& dir : libDirs) {
        result.libpathFlags.push_back("/LIBPATH:" + dir.string());
    }
    return result;
}
#endif

} // namespace

ProgramRun runProgram(const std::string& program, const std::vector<std::string>& arguments, const std::filesystem::path& workingDirectory) {
    const auto result = runCppCompiler(program, arguments, workingDirectory);
    return {result.success, result.diagnostics};
}

namespace {

// As buildNativeArtifact has always told cl.exe apart: by "cl.exe" anywhere in the name, or "cl" alone.
bool namesMsvc(const std::string& compiler) {
    std::string lower = compiler;
    std::transform(lower.begin(), lower.end(), lower.begin(), ::tolower);
    return lower.find("cl.exe") != std::string::npos || lower == "cl";
}


// Whether a multiply and an add may be fused into one instruction, per target, as Konjugate's engine for that target is built
// (engine/CMakeLists.txt), so a program, worker or FMU built here rounds as that engine does: within one expression on macOS, where the
// engine is AppleClang with -ffp-contract=on; never on Linux, where it is GCC (11.4 on the release's ubuntu-22.04 runners, which before
// GCC 14 treats "on" as "off") and never on Windows, where it is MSVC under /fp:precise, which generates no contractions since Visual
// Studio 2022. Clang, and so Zig, fuses within an expression under "on": an FMU Zig built for aarch64 Linux that way differed from the
// Linux engine in the last bits (the release check, 6 of 16 cases). x86-64 without FMA rounds the same either way. What this flag fuses
// is the C++ the engine and the exports share (an Euler step, a schedule): an equation, which the engine interprets one operation at a
// time, is written by the export so that nothing in it fuses (src/codeExport.mjs, KONJUGATE_AS_INTERPRETED).
const char* fpContractFlag(bool macTarget) { return macTarget ? "-ffp-contract=on" : "-ffp-contract=off"; }
// The compiler's whole argument list for buildNativeArtifact, the paths already absolute. Shared with nativeArtifactIdentity, which
// gives it stand-ins for the paths, so a build cache keyed by it changes exactly when the arguments do.
std::vector<std::string> nativeArtifactArguments(const std::string& compiler, const std::string& sourcePath, const std::string& gluePath,
                                                 const std::filesystem::path& includeDirectory, const std::string& artifactPath,
                                                 bool sharedLibrary, [[maybe_unused]] bool needsDynamicLoaderLibrary, [[maybe_unused]] bool selfContained,
                                                 const std::string& zigTarget = {}) {
    const bool isMsvc = namesMsvc(compiler);
    std::vector<std::string> arguments;
    if (isZigCompiler(compiler)) {
        // Konjugate's own compiler (docs/proposals/oneCompilerEveryPlatform.md): told the language, the target (this computer's, or the
        // one an Every platform export builds for) and the oldest system it supports (Zig ignores -mmacosx-version-min), with the engine's
        // flags, and libraries showing only their entry points (each marked to be exported: KONJUGATE_IN_PROCESS_EXPORT, FMI2_Export). Its
        // own libc++ is linked into what it builds, so nothing else is needed at run time; no Xcode SDK is involved. The flags follow the
        // target's system, not this computer's.
        const std::string target = zigTarget.empty() ? zigHostTarget() : zigTarget;
        const bool windowsTarget = target.find("windows") != std::string::npos;
        const bool linuxTarget = target.find("linux") != std::string::npos;
        arguments = {"c++", "-target", target, "-std=c++20", "-O1", fpContractFlag(target.find("macos") != std::string::npos), "-fvisibility=hidden"};
        if (!includeDirectory.empty()) arguments.push_back("-I" + includeDirectory.string());
        if (sharedLibrary) {
            arguments.push_back("-shared");
            if (!windowsTarget) arguments.push_back("-fPIC");
        }
        if (!sharedLibrary && !windowsTarget) arguments.push_back("-pthread");
        arguments.insert(arguments.end(), {sourcePath, gluePath, "-o", artifactPath});
        if (linuxTarget) {
            if (!sharedLibrary) arguments.push_back("-lrt");
            if (needsDynamicLoaderLibrary) arguments.push_back("-ldl");
            // FMI 3.0.2 §2.5.1.4: an ELF binary finds what sits beside it.
            if (sharedLibrary) arguments.push_back("-Wl,-rpath,$ORIGIN");
        }
        return arguments;
    }
    if (isMsvc) {
        arguments = {"/std:c++20", "/O1", "/EHsc", "/nologo"};
        if (selfContained) arguments.push_back("/MT"); // cl.exe's default, said outright: no vcruntime140.dll to find
        if (!includeDirectory.empty()) arguments.push_back("/I" + includeDirectory.string());
        if (sharedLibrary) arguments.push_back("/LD");
        arguments.push_back(sourcePath);
        arguments.push_back(gluePath);
        arguments.push_back("/Fe" + artifactPath);
#ifdef _WIN32
        auto msvcFlags = getMsvcEnvironmentFlags(compiler);
        arguments.insert(arguments.end(), msvcFlags.includeFlags.begin(), msvcFlags.includeFlags.end());
        if (!msvcFlags.libpathFlags.empty()) {
            arguments.push_back("/link");
            arguments.insert(arguments.end(), msvcFlags.libpathFlags.begin(), msvcFlags.libpathFlags.end());
        }
#endif
    } else {
        // Contraction as the engine for this computer is built (fpContractFlag): GCC's own default fuses multiply-adds across
        // statements at -O2 but not at -O1, and Clang's within an expression, either of which would round differently from the engine.
#ifdef __APPLE__
        arguments = {"-std=c++20", "-O1", fpContractFlag(true)};
#else
        arguments = {"-std=c++20", "-O1", fpContractFlag(false)};
#endif
        if (!includeDirectory.empty()) arguments.push_back("-I" + includeDirectory.string());
        if (sharedLibrary) {
            arguments.push_back("-shared");
#ifndef _WIN32
            arguments.push_back("-fPIC"); // a DLL needs none, and clang targeting MSVC refuses it (as in buildFmuSources below)
#endif
        }
#ifndef _WIN32
        if (!sharedLibrary) {
            // Only providerWorker.cpp's shared-memory fast path uses std::thread and POSIX
            // semaphores; the in-process shim (and every other sharedLibrary caller) needs neither.
            arguments.push_back("-pthread");
        }
#endif
#ifdef __APPLE__
        if (const auto sysroot = resolveAppleSdkSysroot(); !sysroot.empty()) {
            arguments.push_back("-isysroot");
            arguments.push_back(sysroot);
        }
        arguments.push_back("-mmacosx-version-min=11.0");
#endif
        arguments.push_back(sourcePath);
        arguments.push_back(gluePath);
        arguments.push_back("-o");
        arguments.push_back(artifactPath);
#ifdef _WIN32
        // MinGW-w64's runtime (libstdc++, libgcc, winpthread) linked in, so the DLL needs nothing but Windows' own DLLs.
        if (selfContained) arguments.push_back("-static");
#endif
#if !defined(_WIN32) && !defined(__APPLE__)
        if (!sharedLibrary) {
            // shm_open/sem_open historically require linking librt on Linux (folded into
            // libc only since glibc 2.34); passing -lrt is harmless on newer glibc too.
            arguments.push_back("-lrt");
        }
        if (needsDynamicLoaderLibrary) arguments.push_back("-ldl");
#endif
    }

    return arguments;
}

} // namespace

std::string compilerIdentity(const std::string& compiler) {
    static std::mutex mutex;
    static std::map<std::string, std::string> known;
    const std::lock_guard<std::mutex> lock(mutex);
    if (const auto found = known.find(compiler); found != known.end()) return found->second;
    std::string identity;
    try {
        // cl.exe has no --version: run with no arguments, it prints its banner ("Microsoft (R) C/C++ Optimizing Compiler Version …").
        if (isZigCompiler(compiler)) {
            // `zig version` (Zig's own) and `zig c++ -dumpversion` (the clang inside it). Not `zig c++ --version`: Zig 0.17.1 then leaves an
            // empty a.o in the folder it runs in, which on macOS and Linux is the engine's (runCppCompiler does not change folder there).
            identity = runCppCompiler(compiler, {"version"}, std::filesystem::temp_directory_path()).diagnostics +
                runCppCompiler(compiler, {"c++", "-dumpversion"}, std::filesystem::temp_directory_path()).diagnostics;
        } else {
            const auto result = runCppCompiler(compiler, namesMsvc(compiler) ? std::vector<std::string>{} : std::vector<std::string>{"--version"},
                std::filesystem::temp_directory_path());
            identity = result.diagnostics;
        }
    } catch (const std::exception& error) {
        // Not found or not runnable: the build itself says so, in its own words; the key only has to differ from a working compiler's.
        identity = std::string("unavailable: ") + error.what();
    }
    known.emplace(compiler, identity);
    return identity;
}

std::string nativeArtifactIdentity(const std::filesystem::path& includeDirectoryArgument, bool sharedLibrary, const std::string& compilerOverride,
                                   bool needsDynamicLoaderLibrary, bool selfContained) {
    const std::string compiler = resolveCompiler(compilerOverride);
    const auto includeDirectory = includeDirectoryArgument.empty() ? includeDirectoryArgument : std::filesystem::absolute(includeDirectoryArgument);
    std::string identity = compiler + '\0' + compilerIdentity(compiler);
    for (const auto& argument : nativeArtifactArguments(compiler, "<source>", "<glue>", includeDirectory, "<artifact>", sharedLibrary,
             needsDynamicLoaderLibrary, selfContained)) {
        identity += '\0' + argument;
    }
    return identity;
}

void buildNativeArtifact(const std::filesystem::path& sourcePathArgument, const std::filesystem::path& gluePathArgument,
                          const std::filesystem::path& includeDirectoryArgument, const std::filesystem::path& artifactPathArgument,
                          bool sharedLibrary, const std::string& compilerOverride, const std::string& failureContext,
                          bool needsDynamicLoaderLibrary, bool selfContained, const std::string& zigTarget) {
    const std::string compiler = resolveCompiler(compilerOverride);

    // The compiler runs in the artifact's directory (see runCppCompiler), so every path handed to it
    // must be absolute -- a relative one would silently start resolving against that directory instead.
    const auto sourcePath = std::filesystem::absolute(sourcePathArgument);
    const auto gluePath = std::filesystem::absolute(gluePathArgument);
    const auto artifactPath = std::filesystem::absolute(artifactPathArgument);
    const auto includeDirectory = includeDirectoryArgument.empty() ? includeDirectoryArgument : std::filesystem::absolute(includeDirectoryArgument);

    const bool isMsvc = namesMsvc(compiler);
    if (!zigTarget.empty() && !isZigCompiler(compiler)) {
        throw std::runtime_error("Only Konjugate's own compiler (Zig) builds for another platform; \"" + compiler + "\" builds for this computer.");
    }
    const auto arguments = nativeArtifactArguments(compiler, sourcePath.string(), gluePath.string(), includeDirectory, artifactPath.string(),
        sharedLibrary, needsDynamicLoaderLibrary, selfContained, zigTarget);

    const auto result = runCppCompiler(compiler, arguments, artifactPath.parent_path());
    if (isMsvc) {
        // cl.exe leaves one .obj per source file next to where it ran; nothing needs them afterwards.
        for (const auto* source : {&sourcePath, &gluePath}) {
            std::error_code ignored;
            std::filesystem::remove(artifactPath.parent_path() / source->stem().concat(".obj"), ignored);
        }
    }
    if (!result.success) {
        std::filesystem::remove(artifactPath);
        throw CodedError("programCompileFailed", "Failed to compile " + failureContext + ":\n" + result.diagnostics,
            MessageArguments().text("what", failureContext).text("diagnostics", result.diagnostics));
    }
}

// ---- A shared library built from someone else's sources (docs/proposals/sourceFmuImport.md) ---------------------------------

namespace {

constexpr std::size_t stepOutputLimit = 256 * 1024;

bool isMsvcCompiler(const std::string& compiler) {
    std::string lower = std::filesystem::path(compiler).filename().string();
    std::transform(lower.begin(), lower.end(), lower.begin(), ::tolower);
    return lower == "cl.exe" || lower == "cl";
}

void keepOutput(std::string& output, const char* data, std::size_t size, bool& truncated) {
    if (output.size() < stepOutputLimit) output.append(data, std::min(size, stepOutputLimit - output.size()));
    if (output.size() >= stepOutputLimit) truncated = true;
}

struct LimitedRunResult {
    bool success = false;
    bool timedOut = false;
    std::string output;
};

#ifdef _WIN32
LimitedRunResult runWithLimits(const std::string& compilerPath, const std::vector<std::string>& arguments,
                               const std::filesystem::path& workingDirectory, std::chrono::steady_clock::time_point deadline) {
    const std::string commandLine = windowsCommandLine::commandLine(compilerPath, arguments);
    HANDLE readEnd = NULL;
    HANDLE writeEnd = NULL;
    SECURITY_ATTRIBUTES attributes{sizeof(SECURITY_ATTRIBUTES), NULL, TRUE};
    if (!CreatePipe(&readEnd, &writeEnd, &attributes, 0)) throw std::runtime_error("Failed to create a pipe for the build.");
    SetHandleInformation(readEnd, HANDLE_FLAG_INHERIT, 0);
    PROCESS_INFORMATION process{};
    STARTUPINFOW startup{};
    startup.cb = sizeof(STARTUPINFOW);
    startup.hStdError = writeEnd;
    startup.hStdOutput = writeEnd;
    startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    startup.dwFlags |= STARTF_USESTDHANDLES;
    std::wstring buffer = windowsCommandLine::wide(commandLine);
    const BOOL started = CreateProcessW(NULL, buffer.data(), NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, workingDirectory.c_str(), &startup, &process);
    CloseHandle(writeEnd);
    if (!started) {
        CloseHandle(readEnd);
        throw std::runtime_error("The compiler \"" + compilerPath + "\" could not be started (error " + std::to_string(GetLastError()) + ").");
    }
    LimitedRunResult result;
    bool truncated = false;
    std::array<char, 4096> chunk{};
    for (;;) {
        DWORD available = 0;
        while (PeekNamedPipe(readEnd, NULL, 0, NULL, &available, NULL) && available > 0) {
            DWORD bytesRead = 0;
            if (!ReadFile(readEnd, chunk.data(), static_cast<DWORD>(std::min<std::size_t>(chunk.size(), available)), &bytesRead, NULL) || bytesRead == 0) break;
            keepOutput(result.output, chunk.data(), bytesRead, truncated);
        }
        if (WaitForSingleObject(process.hProcess, 20) == WAIT_OBJECT_0) break;
        if (std::chrono::steady_clock::now() >= deadline) {
            TerminateProcess(process.hProcess, 1);
            WaitForSingleObject(process.hProcess, INFINITE);
            result.timedOut = true;
            break;
        }
    }
    DWORD bytesRead = 0;
    while (ReadFile(readEnd, chunk.data(), static_cast<DWORD>(chunk.size()), &bytesRead, NULL) && bytesRead > 0) keepOutput(result.output, chunk.data(), bytesRead, truncated);
    CloseHandle(readEnd);
    DWORD exitCode = 1;
    GetExitCodeProcess(process.hProcess, &exitCode);
    CloseHandle(process.hProcess);
    CloseHandle(process.hThread);
    if (truncated) result.output += "\n[… the rest of the compiler's output is left out]";
    result.success = !result.timedOut && exitCode == 0;
    return result;
}
#else
LimitedRunResult runWithLimits(const std::string& compilerPath, const std::vector<std::string>& arguments,
                               const std::filesystem::path& workingDirectory, std::chrono::steady_clock::time_point deadline) {
    int outputPipe[2];
    if (::pipe(outputPipe) != 0) throw std::runtime_error("Failed to create a pipe for the build.");
    const pid_t pid = ::fork();
    if (pid < 0) throw std::runtime_error("Failed to start the build.");
    if (pid == 0) {
        ::setpgid(0, 0);
        ::dup2(outputPipe[1], STDERR_FILENO);
        ::dup2(outputPipe[1], STDOUT_FILENO);
        ::close(outputPipe[0]);
        ::close(outputPipe[1]);
        if (::chdir(workingDirectory.c_str()) != 0) ::_exit(126);
        std::vector<const char*> argv;
        argv.push_back(compilerPath.c_str());
        for (const auto& argument : arguments) argv.push_back(argument.c_str());
        argv.push_back(nullptr);
        ::execvp(compilerPath.c_str(), const_cast<char* const*>(argv.data()));
        std::perror(("The compiler " + compilerPath + " could not be started").c_str());
        ::_exit(127);
    }
    ::close(outputPipe[1]);
    LimitedRunResult result;
    bool truncated = false;
    std::array<char, 4096> chunk{};
    for (;;) {
        const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now()).count();
        if (remaining <= 0) {
            // The compiler and anything it started (cc1, ld) are stopped together: they share its process group.
            ::kill(-pid, SIGKILL);
            ::kill(pid, SIGKILL);
            result.timedOut = true;
            break;
        }
        pollfd watched{outputPipe[0], POLLIN, 0};
        const int ready = ::poll(&watched, 1, static_cast<int>(std::min<long long>(remaining, 1000)));
        if (ready < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (ready == 0) continue;
        const ssize_t bytesRead = ::read(outputPipe[0], chunk.data(), chunk.size());
        if (bytesRead <= 0) break;
        keepOutput(result.output, chunk.data(), static_cast<std::size_t>(bytesRead), truncated);
    }
    ::close(outputPipe[0]);
    int status = 0;
    ::waitpid(pid, &status, 0);
    if (truncated) result.output += "\n[… the rest of the compiler's output is left out]";
    result.success = !result.timedOut && WIFEXITED(status) && WEXITSTATUS(status) == 0;
    return result;
}
#endif

// MSVC's /std: for a C or C++ standard, or nothing where it has none of its own (C89, C99 and C++11 are its defaults' subsets).
std::string msvcStandardFlag(const std::string& standard) {
    if (standard == "c11" || standard == "gnu11") return "/std:c11"; // a C standard comes as its GNU dialect (fmuSourceBuild.mjs)
    if (standard == "c17" || standard == "c18" || standard == "gnu17") return "/std:c17";
    if (standard == "c++14") return "/std:c++14";
    if (standard == "c++17") return "/std:c++17";
    if (standard == "c++20") return "/std:c++20";
    return {};
}

} // namespace

std::vector<BuildStep> sourceLibrarySteps(const SourceLibraryPlan& plan, const std::string& cCompilerArgument, const std::string& cxxCompilerArgument) {
    const std::string cCompiler = cCompilerArgument.empty() ? resolveCompiler({}) : cCompilerArgument;
    const std::string cxxCompiler = cxxCompilerArgument.empty() ? cCompiler : cxxCompilerArgument;
    const bool msvc = isMsvcCompiler(cCompiler);
    const bool zig = isZigCompiler(cCompiler);
    const auto root = std::filesystem::absolute(plan.sourceRoot);
    const auto objects = std::filesystem::absolute(plan.objectDirectory);
    const auto artifact = std::filesystem::absolute(plan.artifactPath);
    std::vector<std::string> platformFlags;
#ifdef __APPLE__
    if (!msvc && !zig) {
        if (const auto sysroot = resolveAppleSdkSysroot(); !sysroot.empty()) platformFlags = {"-isysroot", sysroot};
        platformFlags.push_back("-mmacosx-version-min=11.0");
    }
#endif
#ifdef _WIN32
    const auto msvcFlags = msvc ? getMsvcEnvironmentFlags(cCompiler) : MsvcEnvironmentFlags{};
#endif
    std::vector<BuildStep> steps;
    std::vector<std::string> objectPaths;
    bool anyCxx = false;
    std::size_t index = 0;
    for (const auto& set : plan.sets) {
        const bool cxx = set.language == "c++";
        anyCxx = anyCxx || cxx;
        std::vector<std::string> includes;
        for (const auto& directory : plan.includeFirst) includes.push_back(std::filesystem::absolute(directory).string());
        for (const auto& directory : set.includeDirectories) includes.push_back((root / directory).lexically_normal().string());
        includes.push_back(root.string());
        for (const auto& file : set.files) {
            const auto source = (root / file).lexically_normal();
            const auto object = objects / (std::to_string(index++) + "_" + source.stem().string() + (msvc ? ".obj" : ".o"));
            objectPaths.push_back(object.string());
            std::vector<std::string> arguments;
            if (msvc) {
                arguments = {"/nologo", "/c", cxx ? "/TP" : "/TC", "/O2", "/DNDEBUG"};
                if (const auto standard = msvcStandardFlag(set.standard); !standard.empty()) arguments.push_back(standard);
                if (cxx) arguments.push_back("/EHsc");
                arguments.insert(arguments.end(), set.options.begin(), set.options.end());
                for (const auto& directory : includes) arguments.push_back("/I" + directory);
#ifdef _WIN32
                arguments.insert(arguments.end(), msvcFlags.includeFlags.begin(), msvcFlags.includeFlags.end());
#endif
                for (const auto& definition : set.definitions) arguments.push_back("/D" + definition);
                arguments.push_back(source.string());
                arguments.push_back("/Fo" + object.string());
            } else {
                // Zig is told the language and the target first (`zig cc` / `zig c++ -target …`).
                if (zig) arguments = {cxx ? "c++" : "cc", "-target", zigHostTarget()};
                arguments.insert(arguments.end(), {"-c", "-x", cxx ? "c++" : "c"});
                if (!set.standard.empty()) arguments.push_back("-std=" + set.standard);
                arguments.insert(arguments.end(), {"-O3", "-DNDEBUG"});
#ifndef _WIN32
                arguments.push_back("-fPIC"); // a DLL needs none, and clang targeting MSVC refuses it
#endif
                arguments.insert(arguments.end(), set.options.begin(), set.options.end());
                arguments.insert(arguments.end(), platformFlags.begin(), platformFlags.end());
                for (const auto& directory : includes) arguments.push_back("-I" + directory);
                for (const auto& definition : set.definitions) arguments.push_back("-D" + definition);
                arguments.push_back(source.string());
                arguments.push_back("-o");
                arguments.push_back(object.string());
            }
            steps.push_back({"Compiling " + std::filesystem::path(file).generic_string(), cxx ? cxxCompiler : cCompiler, arguments});
        }
    }
    std::vector<std::string> link;
    if (msvc) {
        link = {"/nologo", "/LD"};
        link.insert(link.end(), objectPaths.begin(), objectPaths.end());
        link.push_back("/Fe" + artifact.string());
        link.push_back("/link");
#ifdef _WIN32
        link.insert(link.end(), msvcFlags.libpathFlags.begin(), msvcFlags.libpathFlags.end());
#endif
        for (const auto& library : plan.libraries) {
            if (library == "m" || library == "pthread") continue; // part of the C runtime on Windows
            link.push_back(library + ".lib");
        }
    } else {
        if (zig) link = {anyCxx ? "c++" : "cc", "-target", zigHostTarget()};
        link.push_back("-shared");
        link.insert(link.end(), platformFlags.begin(), platformFlags.end());
        link.insert(link.end(), objectPaths.begin(), objectPaths.end());
        link.push_back("-o");
        link.push_back(artifact.string());
#if !defined(__APPLE__) && !defined(_WIN32)
        link.push_back("-Wl,-rpath,$ORIGIN"); // ELF only: Windows finds a DLL's dependencies beside it anyway
#endif
        if (plan.threads) link.push_back("-pthread");
        for (const auto& library : plan.libraries) link.push_back("-l" + library);
    }
    steps.push_back({"Linking " + artifact.filename().string(), anyCxx ? cxxCompiler : cCompiler, link});
    return steps;
}

void buildSourceLibrary(const SourceLibraryPlan& plan, const std::vector<BuildStep>& steps,
                        const std::function<void(std::size_t, std::size_t, const BuildStep&)>& onStep) {
    std::filesystem::create_directories(plan.objectDirectory);
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(std::max(1, plan.timeoutSeconds));
    for (std::size_t index = 0; index < steps.size(); ++index) {
        const auto& step = steps[index];
        if (onStep) onStep(index, steps.size(), step);
        const auto result = runWithLimits(step.compiler, step.arguments, std::filesystem::absolute(plan.objectDirectory), deadline);
        if (result.timedOut) {
            std::filesystem::remove(plan.artifactPath);
            throw std::runtime_error(step.what + " was stopped: the build took longer than " + std::to_string(plan.timeoutSeconds) + " s.\n" + result.output);
        }
        if (!result.success) {
            std::filesystem::remove(plan.artifactPath);
            throw std::runtime_error(step.what + " failed:\n" + result.output);
        }
    }
}

} // namespace konjugate::cppToolchain
