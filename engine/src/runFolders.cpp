/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "runFolders.hpp"

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <stdexcept>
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
#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)
#include <sys/stat.h>
#include <unistd.h>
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

void requireOwnCache(const std::filesystem::path& cache) {
#if !defined(_WIN32) && !defined(__EMSCRIPTEN__)
    if (cache.empty()) return;
    struct stat status {};
    if (::stat(cache.c_str(), &status) != 0) return;
    std::string reason;
    if (status.st_uid != ::getuid()) reason = "it belongs to another user";
    else if ((status.st_mode & S_IWOTH) != 0) reason = "anyone may write in it";
    if (!reason.empty()) {
        throw std::runtime_error("The cache folder " + cache.string() + " cannot be trusted: " + reason +
            ", and a build or an FMU someone else put there would run as yours. Name a folder of your own with --cache.");
    }
#else
    (void)cache;
#endif
}

void markUsed(const std::filesystem::path& folder) {
    std::error_code ignored;
    std::filesystem::last_write_time(folder, std::filesystem::file_time_type::clock::now(), ignored);
}

namespace {

// The total size of the files under `folder`.
std::uintmax_t sizeUnder(const std::filesystem::path& folder) {
    std::uintmax_t total = 0;
    std::error_code error;
    for (std::filesystem::recursive_directory_iterator entry(folder, std::filesystem::directory_options::skip_permission_denied, error), end; !error && entry != end;
         entry.increment(error)) {
        std::error_code sizeError;
        if (entry->is_regular_file(sizeError) && !entry->is_symlink(sizeError)) total += entry->file_size(sizeError);
    }
    return total;
}

bool hexName(const std::string& name, std::size_t length) {
    return name.size() == length && std::all_of(name.begin(), name.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); });
}

}

void pruneCache(const std::filesystem::path& cache) {
#if !defined(__EMSCRIPTEN__)
    static bool pruned = false;
    if (pruned || cache.empty()) return;
    pruned = true;
    using Clock = std::filesystem::file_time_type::clock;
    const auto now = Clock::now();
    const auto stamp = cache / ".konjugate-pruned";
    std::error_code error;
    if (const auto last = std::filesystem::last_write_time(stamp, error); !error && now - last < std::chrono::hours(24)) return;
    if (!std::filesystem::is_directory(cache, error)) return;
    std::ofstream(stamp, std::ios::trunc).put('\n');
    markUsed(stamp);

    // What can go: each program build, unpacked FMU and FMU build, by when it was last used (markUsed), and what a killed engine left.
    struct Entry {
        std::filesystem::path path;
        Clock::time_point used;
    };
    std::vector<Entry> kept;
    const auto removeIf = [&](const std::filesystem::path& folder, auto&& kind) {
        std::error_code listing;
        for (std::filesystem::directory_iterator entry(folder, listing), end; !listing && entry != end; entry.increment(listing)) {
            std::error_code status;
            if (entry->is_symlink(status)) continue;
            const auto name = entry->path().filename().string();
            const auto used = entry->last_write_time(status);
            if (status) continue;
            const auto age = now - used;
            const int what = kind(name);
            // 1: a build or an unpacked FMU, kept while used within 30 days; 2: half made by an engine that was killed, gone after two days
            // (an FMU build may run a day: buildFmu --timeout takes up to 86,400 s).
            if (what == 1) {
                if (age > std::chrono::hours(24 * 30)) std::filesystem::remove_all(entry->path(), status);
                else kept.push_back({entry->path(), used});
            } else if (what == 2 && age > std::chrono::hours(48)) {
                std::filesystem::remove_all(entry->path(), status);
            }
        }
    };
    removeIf(cache / "programs", [](const std::string&) { return 1; });
    removeIf(cache / "fmus", [](const std::string& name) {
        if (hexName(name, 64)) return 1;
        return name.size() > 68 && name.compare(name.size() - 4, 4, ".tmp") == 0 ? 2 : 0;
    });
    removeIf(cache / "fmuBuilds", [](const std::string& name) {
        if (hexName(name, 64)) return 1;
        if (name.rfind("building-", 0) == 0) return 2;
        if (name.size() > 64 && hexName(name.substr(0, 64), 64) && (name.substr(64) == ".partial" || name.substr(64) == ".lock")) return 2;
        return 0;
    });
    // Then the least recently used while they take more than 5 GB.
    constexpr std::uintmax_t limit = 5ull * 1024 * 1024 * 1024;
    std::vector<std::pair<Entry, std::uintmax_t>> sized;
    std::uintmax_t total = 0;
    for (auto& entry : kept) {
        const auto size = sizeUnder(entry.path);
        total += size;
        sized.emplace_back(std::move(entry), size);
    }
    if (total <= limit) return;
    std::sort(sized.begin(), sized.end(), [](const auto& left, const auto& right) { return left.first.used < right.first.used; });
    for (const auto& [entry, size] : sized) {
        if (total <= limit) break;
        std::filesystem::remove_all(entry.path, error);
        total -= size;
    }
#else
    (void)cache;
#endif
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
