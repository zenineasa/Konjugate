/* Copyright © 2026-2027 Zenin Easa Panthakkalakath */

#pragma once

// What both FMU import drivers share and that needs no FMI header: loading the FMU's binary, its variable table, finding its binary and
// resources in the folder installed FMUs are in, numbers in messages, and what the FMU said through its logger. The Co-Simulation driver
// (fmiImportedNode.hpp, over the FMI subset headers in engine/include/fmi2 and fmi3) and the Model Exchange driver (fmiModelExchangeNode.hpp,
// over the standard's full headers in engine/include/fmiStandard) include it; the two sets of FMI headers share include guards but not
// their typedefs' shapes, so a translation unit includes one set only.

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <stdexcept>
#include <string>
#include <vector>
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX // or <windows.h> makes min and max macros, breaking std::max in whatever includes this after it
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#endif

namespace konjugate::fmi {

// Cross-platform dlopen()/LoadLibrary() wrapper for loading a compiled FMU's own shared library
// at runtime -- the same pattern already proven in engine/src/providerRuntime.cpp's
// InProcessProviderBackend, generalized here for a THIRD-PARTY binary's exported symbols rather
// than Konjugate's own in-process provider ABI. Shared by engine/src/fmiImport.cpp's
// dependency-free FMU export round-trip validator and by the C++ source generated for general
// FMI import (see engine/src/fmuResolution.cpp) -- both need to dlopen an FMI-compliant shared library and
// drive it through the real FMI2 C API, so this boilerplate is written once, not regenerated as
// text on every codegen call.
class LoadedLibrary {
public:
    explicit LoadedLibrary(const std::filesystem::path& path) {
#ifdef _WIN32
        // Wide, so a path with letters outside the computer's code page (a user name, say) opens as it is.
        handle_ = ::LoadLibraryW(path.c_str());
        if (!handle_) {
            const auto text = path.u8string();
            throw std::runtime_error("Failed to load FMU shared library '" + std::string(text.begin(), text.end()) + "'.");
        }
#else
        handle_ = ::dlopen(path.string().c_str(), RTLD_LOCAL | RTLD_NOW);
        if (!handle_) throw std::runtime_error("Failed to load FMU shared library '" + path.string() + "': " + std::string(::dlerror()));
#endif
    }

    ~LoadedLibrary() {
#ifdef _WIN32
        if (handle_) ::FreeLibrary(handle_);
#else
        if (handle_) ::dlclose(handle_);
#endif
    }

    LoadedLibrary(const LoadedLibrary&) = delete;
    LoadedLibrary& operator=(const LoadedLibrary&) = delete;

    template <typename FunctionPointer>
    FunctionPointer resolve(const char* symbolName) const {
#ifdef _WIN32
        auto* address = ::GetProcAddress(handle_, symbolName);
#else
        auto* address = ::dlsym(handle_, symbolName);
#endif
        if (!address) throw std::runtime_error(std::string("The FMU shared library is missing the symbol '") + symbolName + "'.");
        return reinterpret_cast<FunctionPointer>(address);
    }

    // Null when the library does not export symbolName: for the functions an importer needs only for some FMUs (an
    // integer or Boolean variable's getter, say), so an FMU that never needs one still loads without it.
    template <typename FunctionPointer>
    FunctionPointer resolveOptional(const char* symbolName) const noexcept {
#ifdef _WIN32
        auto* address = ::GetProcAddress(handle_, symbolName);
#else
        auto* address = ::dlsym(handle_, symbolName);
#endif
        return reinterpret_cast<FunctionPointer>(address);
    }

private:
#ifdef _WIN32
    HMODULE handle_ = nullptr;
#else
    void* handle_ = nullptr;
#endif
};

enum class ValueType { float64, float32, int8, uint8, int16, uint16, int32, uint32, int64, uint64, boolean, enumeration };
enum class Role { input, fixedParameter, tunableParameter, output };

// `given`: an input or parameter the project gives a value of its own (`kind: "value"`), which reaches the driver as an input
// port holding that value (the engine's value binding), so changing it does not build the provider again: set once, in
// initialization mode, and never again. Inputs and parameters neither bound nor given a value are not in the spec at all, so the
// FMU keeps its start values.
struct ImportedVariable {
    std::string key;
    std::string name;
    std::uint32_t valueReference = 0;
    ValueType type = ValueType::float64;
    Role role = Role::input;
    bool given = false;
};

struct ImportedFmuSpec {
    std::string providerId;
    std::string modelName;
    std::string instantiationToken;
    // As generated: relative to KONJUGATE_FMU_DIRECTORY, with forward slashes; made absolute, in UTF-8, by locate() below before it is loaded.
    std::string binaryPath;
    // As generated: the resources directory relative to KONJUGATE_FMU_DIRECTORY, or empty when an FMI 3.0 FMU has none. Made by
    // locate() into what the FMU is instantiated with: FMI 2.0 its file: URI, FMI 3.0 its absolute path ending in a separator.
    std::string resourceLocation;
    std::vector<ImportedVariable> variables;
    // False for an FMU that cannot get and serialize its state (canGetAndSetFMUState or canSerializeFMUState not "true"): it declines
    // checkpoints, as a node program may (NodeProviderDescription::checkpoints), instead of failing at the first one.
    bool savesState = true;
};

// The folder installed FMUs are in, as the engine gave it.
inline std::filesystem::path installedFmuDirectory(const std::string& modelName) {
#ifdef _WIN32
    const wchar_t* given = ::_wgetenv(L"KONJUGATE_FMU_DIRECTORY");
#else
    const char* given = std::getenv("KONJUGATE_FMU_DIRECTORY");
#endif
    if (!given || !*given) {
        throw std::runtime_error("The FMU '" + modelName + "' cannot be loaded: the run did not say where installed FMUs are (KONJUGATE_FMU_DIRECTORY).");
    }
    return std::filesystem::path(given);
}

// A path written in UTF-8, as the generated program writes them.
inline std::filesystem::path utf8Path(const std::string& text) { return std::filesystem::path(std::u8string(text.begin(), text.end())); }

// An absolute directory as a file: URI, as the host's pathToFileURL writes one: forward slashes, a drive letter after a third
// slash on Windows, and every byte outside the characters a URI path keeps as they are percent-encoded. On Windows a letter
// outside ASCII is kept as its UTF-8 instead: FMUs there turn the URI into a path with PathCreateFromUrlA (the Reference FMUs
// do), which makes each escape one letter of its own ("na%C3%AFve" becomes "naÃ¯ve"), and reads UTF-8 as it is, the engine's
// code page being UTF-8. An FMU that decodes the escapes itself gets the same bytes either way.
inline std::string fileUri(const std::filesystem::path& directory) {
    const auto generic = directory.generic_u8string();
    std::string uri = "file://";
    if (generic.empty() || generic.front() != u8'/') uri += '/';
    static constexpr char hex[] = "0123456789ABCDEF";
    for (const char8_t unit : generic) {
        const auto byte = static_cast<unsigned char>(unit);
        const bool kept = (byte >= 'a' && byte <= 'z') || (byte >= 'A' && byte <= 'Z') || (byte >= '0' && byte <= '9') ||
            std::strchr("-._!$&'()*+,;=:@/", byte) != nullptr
#ifdef _WIN32
            || byte >= 0x80
#endif
            ;
        if (kept && byte != 0) uri += static_cast<char>(byte);
        else { uri += '%'; uri += hex[byte >> 4]; uri += hex[byte & 15]; }
    }
    return uri;
}

// The spec with its binary and resources made absolute in the folder installed FMUs are in. A path given absolute (an FMU a project keeps,
// unpacked in the engine's cache, or a build there: engine/src/fmuResolution.cpp) is kept as it is, and needs no such folder.
inline ImportedFmuSpec locate(ImportedFmuSpec spec, bool fmi3) {
    const bool relative = !utf8Path(spec.binaryPath).is_absolute() || (!spec.resourceLocation.empty() && !utf8Path(spec.resourceLocation).is_absolute());
    const auto directory = relative ? installedFmuDirectory(spec.modelName) : std::filesystem::path();
    const auto binary = (directory / utf8Path(spec.binaryPath)).make_preferred().u8string(); // UTF-8, opened through utf8Path
    spec.binaryPath.assign(binary.begin(), binary.end());
    if (!spec.resourceLocation.empty()) {
        const auto resources = (directory / utf8Path(spec.resourceLocation)).make_preferred().lexically_normal();
        if (fmi3) {
            const auto text = resources.u8string(); // UTF-8, as the standard has every string it is given
            spec.resourceLocation.assign(text.begin(), text.end());
            if (spec.resourceLocation.back() != std::filesystem::path::preferred_separator) spec.resourceLocation += static_cast<char>(std::filesystem::path::preferred_separator);
        } else {
            spec.resourceLocation = fileUri(resources);
        }
    }
    return spec;
}

inline const char* typeName(ValueType type) {
    switch (type) {
    case ValueType::float64: return "Float64";
    case ValueType::float32: return "Float32";
    case ValueType::int8: return "Int8";
    case ValueType::uint8: return "UInt8";
    case ValueType::int16: return "Int16";
    case ValueType::uint16: return "UInt16";
    case ValueType::int32: return "Int32";
    case ValueType::uint32: return "UInt32";
    case ValueType::int64: return "Int64";
    case ValueType::uint64: return "UInt64";
    case ValueType::boolean: return "Boolean";
    case ValueType::enumeration: return "Enumeration";
    }
    return "unknown";
}

// The shortest of 15 to 17 significant digits that reads back as the same number: 0.1, not 0.10000000000000001.
inline std::string numberText(double value) {
    char buffer[32];
    for (int digits = 15; digits <= 17; ++digits) {
        std::snprintf(buffer, sizeof buffer, "%.*g", digits, value);
        if (std::strtod(buffer, nullptr) == value) break;
    }
    return buffer;
}

// What an FMU said through its logger, kept for the next error: its warnings and errors, the latest last.
class FmuMessages {
public:
    void add(int status, const char* category, const char* message) {
        if (status < 1 || !message || !*message) return; // OK and Pending carry nothing worth reporting
        if (messages_.size() == 8) messages_.erase(messages_.begin());
        std::string line = message;
        if (category && *category && status >= 3) line = std::string(category) + ": " + line;
        messages_.push_back(std::move(line));
    }

    std::string take() {
        std::string text;
        for (const auto& message : messages_) text += (text.empty() ? "" : " ") + message;
        messages_.clear();
        return text;
    }

private:
    std::vector<std::string> messages_;
};

} // namespace konjugate::fmi
