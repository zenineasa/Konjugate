/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "runFolders.hpp"

#include <cstdint>
#include <cstdlib>
#include <string>
#include <system_error>
#include <vector>

#if defined(__APPLE__)
#include <mach-o/dyld.h>
#elif defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace konjugate {

namespace {

std::filesystem::path pathOfUtf8(const std::string& text) { return std::filesystem::path(std::u8string(text.begin(), text.end())); }

std::filesystem::path environmentPath(const char* name) {
#ifdef _WIN32
    std::wstring wide(name, name + std::char_traits<char>::length(name));
    const auto length = ::GetEnvironmentVariableW(wide.c_str(), nullptr, 0);
    if (length == 0) return {};
    std::wstring value(length, L'\0');
    const auto written = ::GetEnvironmentVariableW(wide.c_str(), value.data(), length);
    value.resize(written);
    return std::filesystem::path(value);
#else
    const char* value = std::getenv(name);
    return value && *value ? pathOfUtf8(value) : std::filesystem::path{};
#endif
}

bool isDirectory(const std::filesystem::path& path) {
    std::error_code error;
    return !path.empty() && std::filesystem::is_directory(path, error);
}

bool isFile(const std::filesystem::path& path) {
    std::error_code error;
    return std::filesystem::is_regular_file(path, error);
}

}

std::filesystem::path defaultDataDirectory() {
#if defined(_WIN32)
    const auto appData = environmentPath("APPDATA");
    return appData.empty() ? std::filesystem::path{} : appData / "konjugate";
#elif defined(__APPLE__)
    const auto home = environmentPath("HOME");
    return home.empty() ? std::filesystem::path{} : home / "Library" / "Application Support" / "konjugate";
#else
    if (const auto config = environmentPath("XDG_CONFIG_HOME"); !config.empty()) return config / "konjugate";
    const auto home = environmentPath("HOME");
    return home.empty() ? std::filesystem::path{} : home / ".config" / "konjugate";
#endif
}

// The app's own folders, which the engine on its own shares (src/main.mjs engineFolders). The cache is "engineCache", not "cache": the app's
// data folder already holds Chromium's "Cache", the same folder on a file system that ignores case.
RunFolders defaultRunFolders() {
    const auto data = defaultDataDirectory();
    if (data.empty()) return {};
    return {data / "packages", data / "toolchains", data / "engineCache"};
}

bool isFolderOption(const std::string& name) { return name == "library" || name == "toolchains" || name == "cache"; }

RunFolders runFoldersFrom(int argc, char** argv) {
    auto folders = defaultRunFolders();
    for (int index = 2; index + 1 < argc; ++index) {
        const std::string token = argv[index];
        if (token.rfind("--", 0) != 0 || !isFolderOption(token.substr(2))) continue;
        const auto value = std::filesystem::absolute(pathOfUtf8(argv[index + 1]));
        if (token == "--library") folders.library = value;
        else if (token == "--toolchains") folders.toolchains = value;
        else folders.cache = value;
        ++index;
    }
    return folders;
}

std::filesystem::path executablePath() {
    static const std::filesystem::path path = [] {
        std::error_code error;
#if defined(__APPLE__)
        std::uint32_t size = 0;
        _NSGetExecutablePath(nullptr, &size);
        std::string buffer(size, '\0');
        if (_NSGetExecutablePath(buffer.data(), &size) != 0) return std::filesystem::path{};
        buffer.resize(std::char_traits<char>::length(buffer.c_str()));
        const auto resolved = std::filesystem::canonical(pathOfUtf8(buffer), error);
        return error ? pathOfUtf8(buffer) : resolved;
#elif defined(_WIN32)
        std::wstring buffer(32768, L'\0');
        const auto length = ::GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
        if (length == 0) return std::filesystem::path{};
        buffer.resize(length);
        return std::filesystem::path(buffer);
#elif defined(__EMSCRIPTEN__)
        return std::filesystem::path{};
#else
        const auto resolved = std::filesystem::read_symlink("/proc/self/exe", error);
        return error ? std::filesystem::path{} : resolved;
#endif
    }();
    return path;
}

std::filesystem::path executableDirectory() {
    const auto path = executablePath();
    return path.empty() ? path : path.parent_path();
}

std::filesystem::path engineSdkDirectory() {
    const auto here = executableDirectory();
    if (here.empty()) return {};
    for (const auto& candidate : {here, here.parent_path().parent_path() / "engine"}) {
        if (isDirectory(candidate / "include" / "konjugate") && isFile(candidate / "src" / "providerWorker.cpp")) return candidate.lexically_normal();
    }
    return {};
}

std::filesystem::path packedToolchainsDirectory() {
    const auto here = executableDirectory();
    if (here.empty()) return {};
    for (const auto& candidate : {here.parent_path() / "toolchains", here.parent_path() / "packageResources" / "toolchains"}) {
        if (isDirectory(candidate)) return candidate.lexically_normal();
    }
    return {};
}

}
