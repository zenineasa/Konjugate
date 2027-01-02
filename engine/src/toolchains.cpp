/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "toolchains.hpp"
#include "commandLine.hpp"
#include "cppToolchain.hpp"
#include "jsonText.hpp"
#include "konjugate/processExit.hpp"
#include "messageArguments.hpp"

#include <algorithm>
#include <array>
#include <cctype>
#include <memory>
#include <chrono>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <functional>
#include <iostream>
#include <iterator>
#include <map>
#include <mutex>
#include <optional>
#include <random>
#include <regex>
#include <set>
#include <sstream>
#include <stdexcept>
#include <system_error>
#include <thread>
#include <vector>

#include <openssl/bio.h>
#include <openssl/ecdsa.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#ifndef __EMSCRIPTEN__
#include <zstd.h>
#endif
#ifdef _WIN32
#include <stdlib.h>
#endif

#ifndef KONJUGATE_VERSION
#define KONJUGATE_VERSION ""
#endif

namespace konjugate::toolchains {

namespace {

using jsonText::Value;
using boost::property_tree::ptree;

constexpr const char* manifestName = ".konjugate-toolchain.json";
constexpr const char* verifiedMarkerName = ".konjugate-verified";
constexpr const char* environmentFolderName = "pythonEnvironment";
#ifndef __EMSCRIPTEN__
// The window the archives are packed with (src/packedToolchains.mjs, zstdWindowLog): 128 MiB, more than zstd allows by default.
constexpr int zstdWindowLog = 27;
#endif

// A failure with the app's code for it (src/packedToolchains.mjs ToolchainError: noDescriptor, archiveDamaged, download, unsafePath,
// truncated, incomplete, busy, signature), which the app's notice words (notices.toolchain.failed.<code>).
// `code`: the app's (src/packedToolchains.mjs ToolchainError), which its notice words (notices.toolchain.failed.*). `damaged`: what arrived
// is not what the manifest lists, which `toolchains install` says as TOOLCHAIN_DAMAGED, not as a download that failed.
struct ToolchainError : std::runtime_error {
    ToolchainError(std::string codeGiven, const std::string& message, bool damagedGiven = false)
        : std::runtime_error(message), code(std::move(codeGiven)), damaged(damagedGiven) {}
    std::string code;
    bool damaged = false;
};

std::filesystem::path pathOfUtf8(const std::string& text) { return std::filesystem::path(std::u8string(text.begin(), text.end())); }
std::string utf8OfPath(const std::filesystem::path& path) {
    const auto text = path.u8string();
    return std::string(text.begin(), text.end());
}

std::string environmentText(const char* name) {
    const char* value = std::getenv(name);
    return value ? std::string(value) : std::string();
}

void setEnvironment(const char* name, const std::string& value) {
#ifdef _WIN32
    _putenv_s(name, value.c_str());
#else
    ::setenv(name, value.c_str(), 1);
#endif
}

bool pathExists(const std::filesystem::path& path) {
    std::error_code error;
    return std::filesystem::exists(path, error) && !error;
}

std::optional<std::string> readText(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) return std::nullopt;
    return std::string((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
}

void writeText(const std::filesystem::path& path, const std::string& text) {
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    stream << text;
    stream.close();
    if (!stream) throw std::runtime_error("Could not write " + utf8OfPath(path) + ".");
}

std::string hex(const unsigned char* bytes, std::size_t length) {
    static const char* digits = "0123456789abcdef";
    std::string out;
    out.reserve(length * 2);
    for (std::size_t index = 0; index < length; ++index) {
        out += digits[bytes[index] >> 4];
        out += digits[bytes[index] & 15];
    }
    return out;
}

// A file's digest (SHA-256 or SHA-512) in hex, read in pieces; empty when it cannot be read.
std::string digestOfFile(const std::filesystem::path& path, const EVP_MD* algorithm) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) return {};
    EVP_MD_CTX* context = EVP_MD_CTX_new();
    EVP_DigestInit_ex(context, algorithm, nullptr);
    std::vector<char> buffer(1 << 20);
    while (stream) {
        stream.read(buffer.data(), static_cast<std::streamsize>(buffer.size()));
        if (stream.gcount() > 0) EVP_DigestUpdate(context, buffer.data(), static_cast<std::size_t>(stream.gcount()));
    }
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int length = 0;
    EVP_DigestFinal_ex(context, digest, &length);
    EVP_MD_CTX_free(context);
    return hex(digest, length);
}

std::string digestOfBytes(const std::string& bytes, const EVP_MD* algorithm) {
    unsigned char digest[EVP_MAX_MD_SIZE];
    unsigned int length = 0;
    EVP_Digest(bytes.data(), bytes.size(), digest, &length, algorithm, nullptr);
    return hex(digest, length);
}

std::uintmax_t sizeOf(const std::filesystem::path& path) {
    std::error_code error;
    const auto size = std::filesystem::file_size(path, error);
    return error ? static_cast<std::uintmax_t>(-1) : size;
}

std::string randomHex(std::size_t bytes) {
    std::random_device device;
    std::string out;
    for (std::size_t index = 0; index < bytes; ++index) {
        const auto value = static_cast<unsigned char>(device());
        out += hex(&value, 1);
    }
    return out;
}

// new Date().toISOString().
std::string isoNow() {
    const auto now = std::chrono::system_clock::now();
    const auto milliseconds = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count() % 1000;
    const auto seconds = std::chrono::system_clock::to_time_t(now);
    std::tm utc{};
#ifdef _WIN32
    gmtime_s(&utc, &seconds);
#else
    gmtime_r(&seconds, &utc);
#endif
    char text[64];
    std::snprintf(text, sizeof text, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday, utc.tm_hour, utc.tm_min, utc.tm_sec,
        static_cast<int>(milliseconds));
    return text;
}

// ---- Progress ----------------------------------------------------------------------------------------------------------------------------

std::string displayName(const std::string& name) { return name == "zig" ? "Konjugate's compiler (Zig)" : name == "python" ? "Konjugate's Python" : name; }

// Said on standard error as it goes: for the app (KONJUGATE_APP_EVENTS=json), one line of JSON per step, which it shows in the
// notice every project window has (src/renderer/renderer.mjs, #toolchainNotice) as it did when it prepared them itself; for a person, a line
// when a step begins.
void report(const std::string& name, const std::string& phase, double done = 0, double total = 0, const std::string& code = {}) {
    if (environmentText("KONJUGATE_APP_EVENTS") == "json") {
        auto event = Value::object();
        event.set("name", Value::ofString(name));
        event.set("phase", Value::ofString(phase));
        if (total > 0) {
            event.set("done", Value::ofNumber(done));
            event.set("total", Value::ofNumber(total));
        }
        if (!code.empty()) event.set("code", Value::ofString(code));
        std::cerr << "TOOLCHAIN_PROGRESS " << jsonText::stringify(event) << std::endl;
        return;
    }
    static std::mutex saying;
    static std::map<std::string, std::string> said;
    const std::lock_guard<std::mutex> held(saying);
    if (said[name] == phase) return;
    said[name] = phase;
    static const std::map<std::string, std::string> words = {
        {"checking", "checking its archive"}, {"downloading", "downloading it"}, {"unpacking", "unpacking it"}, {"verifying", "checking every file"},
        {"warming", "building its runtime for this computer (once, a minute or two)"}, {"environment", "making its environment"}};
    if (const auto found = words.find(phase); found != words.end()) std::cerr << "Preparing " << displayName(name) << ": " << found->second << "..." << std::endl;
}

// ---- Archives: zstd, then tar (src/packedToolchains.mjs extractTar) -------------------------------------------------------------------

std::filesystem::path safeTarget(const std::filesystem::path& root, const std::string& name) {
    auto clean = name;
    while (!clean.empty() && clean.back() == '/') clean.pop_back();
    const bool drive = clean.size() >= 2 && std::isalpha(static_cast<unsigned char>(clean[0])) && clean[1] == ':';
    if (clean.empty() || clean.front() == '/' || drive) throw ToolchainError("unsafePath", "The archive names a path outside its folder: \"" + name + "\".");
    auto target = root;
    std::stringstream parts(clean);
    for (std::string part; std::getline(parts, part, '/');) {
#ifdef _WIN32
        // On Windows a backslash separates too and a colon names a drive or a stream: either would let a part leave its folder.
        if (part.find_first_of("\\:") != std::string::npos) throw ToolchainError("unsafePath", "The archive names a path outside its folder: \"" + name + "\".");
#endif
        if (part.empty() || part == "..") throw ToolchainError("unsafePath", "The archive names a path outside its folder: \"" + name + "\".");
        target /= pathOfUtf8(part);
    }
    return target;
}

class TarReader {
public:
    explicit TarReader(std::filesystem::path root) : root_(std::move(root)) {}

    void feed(const char* data, std::size_t size) {
        pending_.append(data, size);
        std::size_t at = 0;
        while (!ended_) {
            if (current_) {
                if (current_->left > 0) {
                    if (at >= pending_.size()) break;
                    const auto take = static_cast<std::size_t>(std::min<std::uintmax_t>(current_->left, pending_.size() - at));
                    if (current_->stream) current_->stream->write(pending_.data() + at, static_cast<std::streamsize>(take));
                    else if (current_->keep) current_->buffer.append(pending_.data() + at, take);
                    current_->left -= take;
                    at += take;
                    if (current_->left > 0) break;
                }
                if (pending_.size() - at < current_->pad) break;
                at += current_->pad;
                finishEntry();
                continue;
            }
            if (pending_.size() - at < 512) break;
            const std::string_view header(pending_.data() + at, 512);
            at += 512;
            if (std::all_of(header.begin(), header.end(), [](char c) { return c == '\0'; })) { ended_ = true; break; }
            beginEntry(header);
        }
        pending_.erase(0, at);
    }

    void finish() {
        if (current_ && current_->stream) current_->stream->close();
        if (!ended_) throw ToolchainError("truncated", "The archive ended before its last entry.");
        // Links last, so none can redirect a file written after it; and none is made through another link (`a -> .` then `a/b -> ../x`
        // each land inside, but together `b` would be made beside the folder, pointing out of it).
        for (const auto& [target, linkName] : links_) {
            std::error_code error;
            for (auto folder = target.parent_path(); folder != root_ && folder.has_relative_path() && folder != folder.parent_path(); folder = folder.parent_path()) {
                if (std::filesystem::is_symlink(std::filesystem::symlink_status(folder, error))) {
                    throw ToolchainError("unsafePath", "The archive's link " + utf8OfPath(target.lexically_relative(root_)) + " is made through another link.");
                }
            }
            std::filesystem::create_directories(target.parent_path(), error);
            std::filesystem::create_symlink(pathOfUtf8(linkName), target, error);
            if (error) throw ToolchainError("incomplete", "The link " + utf8OfPath(target) + " could not be made: " + error.message() + ".");
        }
    }

private:
    struct Entry {
        std::uintmax_t left = 0;
        std::size_t pad = 0;
        std::unique_ptr<std::ofstream> stream;
        std::filesystem::path path;
        bool executable = false;
        bool keep = false;
        bool pax = false;
        std::string buffer;
    };

    static std::uintmax_t readOctal(std::string_view bytes) {
        std::uintmax_t value = 0;
        bool any = false;
        for (const char character : bytes) {
            if (character == '\0') break;
            if (character == ' ') { if (any) break; continue; }
            if (character < '0' || character > '7') break;
            value = value * 8 + static_cast<std::uintmax_t>(character - '0');
            any = true;
        }
        return value;
    }
    static std::string readField(std::string_view bytes) {
        const auto end = bytes.find('\0');
        return std::string(bytes.substr(0, end));
    }

    void beginEntry(std::string_view header) {
        const char type = header[156] ? header[156] : '0';
        const auto size = readOctal(header.substr(124, 12));
        const auto prefix = readField(header.substr(345, 155));
        auto name = paxPath_ ? *paxPath_ : (prefix.empty() ? readField(header.substr(0, 100)) : prefix + "/" + readField(header.substr(0, 100)));
        const auto linkName = paxLink_ ? *paxLink_ : readField(header.substr(157, 100));
        const std::size_t pad = static_cast<std::size_t>((512 - (size % 512)) % 512);
        current_ = std::make_unique<Entry>();
        current_->left = size;
        current_->pad = pad;
        if (type == 'x') { current_->keep = true; current_->pax = true; return; }
        if (type == 'g') return;
        paxPath_.reset();
        paxLink_.reset();
        if (name.rfind("./", 0) == 0) name.erase(0, 2);
        if (name.empty() || name == ".") return;
        const auto target = safeTarget(root_, name);
        std::error_code error;
        if (type == '5') {
            std::filesystem::create_directories(target, error);
            return;
        }
        if (type == '0' || type == '7') {
            std::filesystem::create_directories(target.parent_path(), error);
            current_->stream = std::make_unique<std::ofstream>(target, std::ios::binary | std::ios::trunc);
            if (!*current_->stream) throw ToolchainError("incomplete", "Could not write " + utf8OfPath(target) + ".");
            current_->path = target;
            current_->executable = (readOctal(header.substr(100, 8)) & 0111) != 0;
            return;
        }
        if (type == '2') {
#ifdef _WIN32
            if (linkName.find_first_of("\\:") != std::string::npos) throw ToolchainError("unsafePath", "The archive's link " + name + " points outside its folder (" + linkName + ").");
#endif
            const auto landing = (target.parent_path() / pathOfUtf8(linkName)).lexically_normal();
            const auto rootText = utf8OfPath(root_.lexically_normal());
            const auto landingText = utf8OfPath(landing);
            const bool insideRoot = landingText == rootText || landingText.rfind(rootText + std::string(1, static_cast<char>(std::filesystem::path::preferred_separator)), 0) == 0;
            if ((!linkName.empty() && linkName.front() == '/') || !insideRoot) {
                throw ToolchainError("unsafePath", "The archive's link " + name + " points outside its folder (" + linkName + ").");
            }
            links_.emplace_back(target, linkName);
            return;
        }
        throw ToolchainError("unsafePath", std::string("The archive has an entry of a kind Konjugate does not unpack (type ") + type + "): " + name + ".");
    }

    void finishEntry() {
        if (current_->stream) {
            current_->stream->close();
            if (!*current_->stream) throw ToolchainError("incomplete", "Could not write " + utf8OfPath(current_->path) + ".");
            using std::filesystem::perms;
            const auto mode = current_->executable ? perms::owner_all | perms::group_read | perms::group_exec | perms::others_read | perms::others_exec
                                                   : perms::owner_read | perms::owner_write | perms::group_read | perms::others_read;
            std::error_code error;
            std::filesystem::permissions(current_->path, mode, std::filesystem::perm_options::replace, error);
        }
        if (current_->pax) {
            // "<length> <key>=<value>\n" records.
            const auto& bytes = current_->buffer;
            std::size_t at = 0;
            while (at < bytes.size()) {
                const auto space = bytes.find(' ', at);
                if (space == std::string::npos) break;
                const auto length = std::strtoull(bytes.substr(at, space - at).c_str(), nullptr, 10);
                if (length == 0 || at + length > bytes.size()) break;
                const auto record = bytes.substr(space + 1, at + length - 1 - (space + 1));
                const auto equals = record.find('=');
                if (equals != std::string::npos) {
                    const auto key = record.substr(0, equals);
                    if (key == "path") paxPath_ = record.substr(equals + 1);
                    else if (key == "linkpath") paxLink_ = record.substr(equals + 1);
                }
                at += length;
            }
        }
        current_.reset();
    }

    std::filesystem::path root_;
    std::string pending_;
    std::unique_ptr<Entry> current_;
    std::optional<std::string> paxPath_;
    std::optional<std::string> paxLink_;
    std::vector<std::pair<std::filesystem::path, std::string>> links_;
    bool ended_ = false;
};

void extractArchive(const std::filesystem::path& archive, const std::filesystem::path& root, const std::string& name, double unpackedSize) {
#ifdef __EMSCRIPTEN__
    static_cast<void>(archive);
    static_cast<void>(root);
    static_cast<void>(name);
    static_cast<void>(unpackedSize);
    throw ToolchainError("unknown", "The web edition has no toolchains.");
#else
    std::ifstream input(archive, std::ios::binary);
    if (!input) throw ToolchainError("archiveDamaged", "Could not read " + utf8OfPath(archive) + ".");
    ZSTD_DStream* stream = ZSTD_createDStream();
    ZSTD_DCtx_setParameter(stream, ZSTD_d_windowLogMax, zstdWindowLog);
    TarReader tar(root);
    std::vector<char> in(ZSTD_DStreamInSize());
    std::vector<char> out(ZSTD_DStreamOutSize());
    double unpacked = 0;
    std::size_t last = 0;
    try {
        while (input) {
            input.read(in.data(), static_cast<std::streamsize>(in.size()));
            ZSTD_inBuffer inBuffer{in.data(), static_cast<std::size_t>(input.gcount()), 0};
            while (inBuffer.pos < inBuffer.size) {
                ZSTD_outBuffer outBuffer{out.data(), out.size(), 0};
                const auto status = ZSTD_decompressStream(stream, &outBuffer, &inBuffer);
                if (ZSTD_isError(status)) throw ToolchainError("archiveDamaged", std::string("The archive cannot be unpacked: ") + ZSTD_getErrorName(status) + ".");
                tar.feed(out.data(), outBuffer.pos);
                unpacked += static_cast<double>(outBuffer.pos);
                if (static_cast<std::size_t>(unpacked) - last > (32u << 20)) {
                    last = static_cast<std::size_t>(unpacked);
                    report(name, "unpacking", unpacked, unpackedSize);
                }
            }
        }
        tar.finish();
    } catch (...) {
        ZSTD_freeDStream(stream);
        throw;
    }
    ZSTD_freeDStream(stream);
#endif
}

// Every file and link of an unpacked toolchain against its manifest (src/packedToolchains.mjs checkUnpacked); the problems found.
std::vector<std::string> checkUnpacked(const std::filesystem::path& directory, bool hashes) {
    const auto text = readText(directory / manifestName);
    Value manifest;
    try {
        if (!text) throw std::runtime_error("missing");
        manifest = jsonText::parse(*text);
    } catch (const std::exception&) {
        return {std::string(manifestName) + " is missing or unreadable"};
    }
    std::vector<std::string> problems;
    const auto fullPath = [&](const std::string& path) {
        auto full = directory;
        std::stringstream parts(path);
        for (std::string part; std::getline(parts, part, '/');) full /= pathOfUtf8(part);
        return full;
    };
    if (const auto* files = manifest.member("files"); files && files->isObject()) {
        for (const auto& [path, expected] : files->members) {
            const auto full = fullPath(path);
            std::error_code error;
            const auto status = std::filesystem::status(full, error);
            if (error || !std::filesystem::exists(status)) { problems.push_back(path + " is missing"); continue; }
            const auto* size = expected.member("size");
            const auto actual = std::filesystem::file_size(full, error);
            if (error || !size || static_cast<double>(actual) != size->number) { problems.push_back(path + " is not the size it was packed at"); continue; }
#ifndef _WIN32
            if (jsonText::truthy(expected.member("executable")) && (status.permissions() & (std::filesystem::perms::owner_exec | std::filesystem::perms::group_exec |
                std::filesystem::perms::others_exec)) == std::filesystem::perms::none) {
                problems.push_back(path + " is not executable");
            }
#endif
            if (hashes && digestOfFile(full, EVP_sha256()) != jsonText::stringOf(expected.member("sha256"))) problems.push_back(path + " differs from the one packed");
        }
    }
    if (const auto* links = manifest.member("links"); links && links->isObject()) {
        for (const auto& [path, target] : links->members) {
            std::error_code error;
            const auto found = std::filesystem::read_symlink(fullPath(path), error);
            if (error) problems.push_back("the link " + path + " is missing");
            else if (utf8OfPath(found) != jsonText::stringOf(&target)) problems.push_back(path + " links elsewhere");
        }
    }
    return problems;
}

// ---- Locks and downloads -----------------------------------------------------------------------------------------------------------------

// Waits for, then holds, a lock file beside the toolchains, so two engines (or an engine and the app) never unpack one toolchain at once.
// A lock older than ten minutes (a process that crashed) is taken over (src/packedToolchains.mjs withLock).
class Lock {
public:
    explicit Lock(std::filesystem::path path) : path_(std::move(path)) {
        const auto started = std::chrono::steady_clock::now();
        for (;;) {
            errno = 0;
            if (FILE* file = std::fopen(utf8OfPath(path_).c_str(), "wx")) {
                std::fprintf(file, "engine %s\n", isoNow().c_str());
                std::fclose(file);
                return;
            }
            // Only a lock someone holds is waited for: a folder that cannot be written in is said at once.
            if (errno != EEXIST) {
                const int reason = errno;
                std::error_code exists;
                if (!std::filesystem::exists(path_, exists)) throw ToolchainError("incomplete", "Could not make the lock " + utf8OfPath(path_) + ": " + std::generic_category().message(reason) + ".");
            }
            std::error_code error;
            const auto modified = std::filesystem::last_write_time(path_, error);
            if (!error && std::filesystem::file_time_type::clock::now() - modified > std::chrono::minutes(10)) {
                std::filesystem::remove(path_, error);
                continue;
            }
            if (std::chrono::steady_clock::now() - started > std::chrono::minutes(15)) {
                throw ToolchainError("busy", "Another Konjugate is preparing this toolchain (" + utf8OfPath(path_) + ").");
            }
            std::this_thread::sleep_for(std::chrono::milliseconds(250));
        }
    }
    ~Lock() {
        std::error_code error;
        std::filesystem::remove(path_, error);
    }
    Lock(const Lock&) = delete;
    Lock& operator=(const Lock&) = delete;

private:
    std::filesystem::path path_;
};

// curl's arguments for fetching `url` into `path`: a server that stops answering (under a byte a second for two minutes) ends the download
// rather than holding it forever, and a URL is never read as an option.
std::vector<std::string> curlArguments(const std::string& url, const std::filesystem::path& path) {
    if (url.empty() || url.front() == '-') throw ToolchainError("download", "The release address is not a URL: " + url + ".");
    return {"--fail", "--location", "--silent", "--show-error", "--retry", "3", "--connect-timeout", "60", "--speed-limit", "1", "--speed-time", "120",
        "--output", utf8OfPath(path), url};
}

// Downloads `url` to `path` with curl (on every system Konjugate supports: macOS, Windows 10 and later, and the Linux systems clusters run),
// kept only when its size and digest are those expected.
void downloadChecked(const std::string& url, const std::filesystem::path& path, double size, const std::string& digest, const EVP_MD* algorithm,
                     const std::string& name) {
    std::error_code error;
    std::filesystem::create_directories(path.parent_path(), error);
    const auto partial = std::filesystem::path(path.string() + ".partial-" + randomHex(4));
    report(name, "downloading", 0, size);
    const auto run = cppToolchain::runProgram("curl", curlArguments(url, partial));
    if (!run.success) {
        std::filesystem::remove(partial, error);
        auto reason = jsonText::trim(run.output);
        throw ToolchainError("download", "Downloading " + url + " failed" + (reason.empty() ? std::string(".") : ": " + reason));
    }
    const auto received = sizeOf(partial);
    const auto found = digestOfFile(partial, algorithm);
    if ((size > 0 && static_cast<double>(received) != size) || found != digest) {
        std::filesystem::remove(partial, error);
        throw ToolchainError("download", url + " is not the expected file (" + std::to_string(received) + " bytes).", true);
    }
    std::filesystem::rename(partial, path, error);
    if (error) throw ToolchainError("download", "Could not keep " + utf8OfPath(path) + ": " + error.message() + ".");
}

// ---- Finding a toolchain -----------------------------------------------------------------------------------------------------------------

std::string executableName(const std::string& name) {
#ifdef _WIN32
    return name == "python" ? "python.exe" : name + ".exe";
#else
    return name == "python" ? "bin/python3" : name;
#endif
}

std::filesystem::path executableIn(const std::filesystem::path& directory, const std::string& name) {
    auto path = directory;
    std::stringstream parts(executableName(name));
    for (std::string part; std::getline(parts, part, '/');) path /= part;
    return path;
}

struct Toolchain {
    std::filesystem::path directory;
    std::string version;
    bool darwinHeaders = true;
};

std::optional<Value> readJson(const std::filesystem::path& path) {
    const auto text = readText(path);
    if (!text) return std::nullopt;
    try {
        return jsonText::parse(*text);
    } catch (const std::exception&) {
        return std::nullopt;
    }
}

bool darwinHeadersOf(const Value& identity) {
    const auto* parts = identity.member("parts");
    const auto* headers = parts && parts->isObject() ? parts->member("darwinHeaders") : nullptr;
    return !(headers && headers->kind == Value::Kind::boolean && !headers->boolean);
}

// This installation's packed archive's descriptor for a toolchain (<name>-<version>-<platform>.tar.zst.json).
std::optional<Value> packedDescriptor(const std::string& name) {
    const auto folder = packedToolchainsDirectory();
    if (folder.empty()) return std::nullopt;
    const auto suffix = "-" + platformKey() + ".tar.zst.json";
    std::error_code error;
    for (std::filesystem::directory_iterator entry(folder, error), end; !error && entry != end; entry.increment(error)) {
        const auto file = utf8OfPath(entry->path().filename());
        if (file.rfind(name + "-", 0) != 0 || file.size() <= suffix.size() || file.compare(file.size() - suffix.size(), suffix.size(), suffix) != 0) continue;
        if (auto descriptor = readJson(entry->path()); descriptor && jsonText::stringOf(descriptor->member("name")) == name) return descriptor;
    }
    return std::nullopt;
}

std::filesystem::path unpackedDirectory(const std::filesystem::path& toolchains, const std::string& name, const std::string& version, const std::string& sha256) {
    return toolchains / pathOfUtf8(name + "-" + version + "-" + platformKey() + "-" + sha256.substr(0, 12));
}

bool isReady(const std::filesystem::path& directory, const std::string& sha256) {
    const auto marker = readText(directory / verifiedMarkerName);
    return marker && jsonText::trim(*marker) == sha256 && checkUnpacked(directory, false).empty();
}

// Whether `file` is an unpacked copy of toolchain `name` (unpackedDirectory: `<name>-<version>-<platform>-<12 hex>`), not its lock, a copy
// still being unpacked (`.partial-`) or Zig's cache (`zig-cache`, which starts the same way).
bool isUnpackedCopy(const std::string& file, const std::string& name) {
    if (file.rfind(name + "-", 0) != 0 || file.find(".partial-") != std::string::npos || file.size() < name.size() + 1 + 13) return false;
    const auto tail = std::string_view(file).substr(file.size() - 13);
    return tail[0] == '-' && std::all_of(tail.begin() + 1, tail.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); });
}

// Who uses an unpacked copy: `.konjugate-owners` in it, a line per installation that unpacked or used it (src/packedToolchains.mjs keeps the
// same file). An installation is named by the folder its archives come from (the app's resources/toolchains, a checkout's
// out/packageResources/toolchains) or, for the engine on its own (`toolchains install`), by its own folder.
constexpr const char* ownersFileName = ".konjugate-owners";

std::string installationOf(const std::filesystem::path& folder) {
    std::error_code error;
    const auto canonical = std::filesystem::weakly_canonical(folder, error);
    return utf8OfPath(error ? folder : canonical);
}

std::vector<std::string> ownersOf(const std::filesystem::path& directory) {
    std::vector<std::string> owners;
    if (const auto text = readText(directory / ownersFileName)) {
        std::istringstream lines(*text);
        for (std::string line; std::getline(lines, line);) if (!jsonText::trim(line).empty()) owners.push_back(jsonText::trim(line));
    }
    return owners;
}

// Names `owner` among the copy's users, once (a copy in a folder that cannot be written in is used all the same).
void addOwner(const std::filesystem::path& directory, const std::string& owner) {
    if (owner.empty()) return;
    auto owners = ownersOf(directory);
    if (std::find(owners.begin(), owners.end(), owner) != owners.end()) return;
    owners.push_back(owner);
    std::string text;
    for (const auto& line : owners) text += line + "\n";
    try {
        writeText(directory / ownersFileName, text);
    } catch (const std::exception&) {
    }
}

// Removes the unpacked copies of toolchain `name` but `keep` that no other installation may still use (src/packedToolchains.mjs
// removeOtherVersions): a copy `owner` alone uses (this installation's older version, as an update leaves it), one whose every user is gone
// from this computer (an app moved or removed), and one unpacked before copies named their users. A copy another installation on this
// computer uses (the app at one version, a pip or downloaded engine at another, sharing the toolchains folder) is kept: removing it would
// leave that one without its compiler or Python, perhaps while it compiles.
void removeOtherVersions(const std::filesystem::path& toolchains, const std::string& name, const std::filesystem::path& keep, const std::string& owner) {
    std::error_code error;
    std::vector<std::filesystem::path> gone;
    for (std::filesystem::directory_iterator entry(toolchains, error), end; !error && entry != end; entry.increment(error)) {
        const auto file = utf8OfPath(entry->path().filename());
        if (!isUnpackedCopy(file, name) || entry->path() == keep) continue;
        const auto owners = ownersOf(entry->path());
        const bool unused = std::all_of(owners.begin(), owners.end(), [&](const std::string& other) {
            std::error_code missing;
            return other == owner || !std::filesystem::exists(pathOfUtf8(other), missing);
        });
        if (unused) gone.push_back(entry->path());
    }
    for (const auto& path : gone) std::filesystem::remove_all(path, error);
}

// Unpacks `archive` (already checked) into its folder under `toolchains`, checking the manifest packed with it (against `manifestSha256`
// when the archive's descriptor gives it) and every file, and puts it in place only then, with its verified marker.
std::filesystem::path unpackChecked(const std::filesystem::path& archive, const std::filesystem::path& toolchains, const std::string& name,
                                    const std::filesystem::path& directory, const std::string& sha256, const std::string& manifestSha256, double unpackedSize,
                                    double fileCount, const std::string& owner) {
    const auto staging = std::filesystem::path(directory.string() + ".partial-" + randomHex(4));
    std::error_code error;
    std::filesystem::remove_all(staging, error);
    std::filesystem::create_directories(staging, error);
    try {
        report(name, "unpacking", 0, unpackedSize);
        extractArchive(archive, staging, name, unpackedSize);
        report(name, "verifying", 0, fileCount);
        const auto manifest = readText(staging / manifestName);
        if (!manifest || (!manifestSha256.empty() && digestOfBytes(*manifest, EVP_sha256()) != manifestSha256)) {
            throw ToolchainError("incomplete", "The unpacked manifest is not the one packed.");
        }
        const auto problems = checkUnpacked(staging, true);
        if (!problems.empty()) {
            std::string listed;
            for (std::size_t index = 0; index < problems.size() && index < 5; ++index) listed += (index ? "; " : "") + problems[index];
            throw ToolchainError("incomplete", "The unpacked toolchain is not whole: " + listed + ".");
        }
        std::filesystem::remove_all(directory, error);
        std::filesystem::rename(staging, directory, error);
        if (error) throw ToolchainError("incomplete", "Could not put the toolchain in place: " + error.message() + ".");
        addOwner(directory, owner);
        writeText(directory / verifiedMarkerName, sha256 + "\n");
    } catch (...) {
        std::filesystem::remove_all(staging, error);
        throw;
    }
    removeOtherVersions(toolchains, name, directory, owner);
    return directory;
}

// Where a release keeps its assets (src/appToolchains.mjs releaseAssetUrl); KONJUGATE_RELEASE_URL names another (a mirror, or a folder
// as a file:// URL on a computer without the internet).
std::string releaseUrl() {
    const auto given = environmentText("KONJUGATE_RELEASE_URL");
    if (!given.empty()) return given.back() == '/' ? given.substr(0, given.size() - 1) : given;
    return std::string("https://github.com/zenineasa/Konjugate/releases/download/v") + KONJUGATE_VERSION;
}

// A toolchain this installation or the toolchains folder has, made ready (unpacked and checked) when `prepare`; nothing when there is none.
std::optional<Toolchain> findToolchain(const std::string& name, const std::filesystem::path& toolchains, bool prepare) {
    // KONJUGATE_PYTHON_HOME (an unpacked python/ folder) stands in for Konjugate's Python in a checkout and in tests (src/pythonToolchain.mjs).
    if (name == "python") {
        const auto home = environmentText("KONJUGATE_PYTHON_HOME");
        if (!home.empty()) {
            if (!pathExists(executableIn(pathOfUtf8(home), name))) return std::nullopt;
            const auto identity = readJson(pathOfUtf8(home) / manifestName);
            return Toolchain{pathOfUtf8(home), identity ? jsonText::stringOf(identity->member("version")) : std::string("home"), true};
        }
    }
    // Carried unpacked, used in place (the strict snap: resources/toolchains/<name>, read-only and checked whole by snapd).
    if (const auto packed = packedToolchainsDirectory(); !packed.empty()) {
        if (const auto identity = readJson(packed / name / manifestName); identity && jsonText::stringOf(identity->member("name")) == name) {
            return Toolchain{packed / name, jsonText::stringOf(identity->member("version")), darwinHeadersOf(*identity)};
        }
    }
    if (const auto descriptor = packedDescriptor(name)) {
        const auto version = jsonText::stringOf(descriptor->member("version"));
        const auto sha256 = jsonText::stringOf(descriptor->member("sha256"));
        const auto directory = unpackedDirectory(toolchains, name, version, sha256);
        Toolchain found{directory, version, darwinHeadersOf(*descriptor)};
        const auto owner = installationOf(packedToolchainsDirectory());
        if (!prepare) return found;
        if (isReady(directory, sha256)) {
            addOwner(directory, owner);
            return found;
        }
        std::error_code error;
        std::filesystem::create_directories(toolchains, error);
        Lock lock(toolchains / (name + ".lock"));
        if (isReady(directory, sha256)) {
            addOwner(directory, owner);
            return found;
        }
        const auto size = descriptor->member("size") ? descriptor->member("size")->number : 0;
        report(name, "checking", 0, size);
        const auto file = jsonText::stringOf(descriptor->member("file"));
        auto archive = packedToolchainsDirectory() / pathOfUtf8(file);
        const auto matches = [&](const std::filesystem::path& path) {
            return static_cast<double>(sizeOf(path)) == size && digestOfFile(path, EVP_sha256()) == sha256;
        };
        if (!matches(archive)) {
            // The repair path: the same archive from the release's assets, under the same checks.
            if (std::string(KONJUGATE_VERSION).empty() && environmentText("KONJUGATE_RELEASE_URL").empty()) {
                throw ToolchainError("archiveDamaged", file + " is missing or damaged, and there is nowhere to download it again.");
            }
            archive = toolchains / "downloads" / pathOfUtf8(file);
            if (!matches(archive)) downloadChecked(releaseUrl() + "/" + file, archive, size, sha256, EVP_sha256(), name);
        }
        unpackChecked(archive, toolchains, name, directory, sha256, jsonText::stringOf(descriptor->member("manifestSha256")),
            descriptor->member("unpackedSize") ? descriptor->member("unpackedSize")->number : 0,
            descriptor->member("fileCount") ? descriptor->member("fileCount")->number : 0, owner);
        report(name, "ready");
        return found;
    }
    // No archive of this installation's (the engine on its own): one `toolchains install` put in the toolchains folder, the newest.
    std::optional<Toolchain> newest;
    std::filesystem::file_time_type newestTime{};
    std::error_code error;
    const auto suffix = "-" + platformKey() + "-";
    for (std::filesystem::directory_iterator entry(toolchains, error), end; !error && entry != end; entry.increment(error)) {
        const auto file = utf8OfPath(entry->path().filename());
        if (file.rfind(name + "-", 0) != 0 || file.find(".partial-") != std::string::npos) continue;
        const auto at = file.rfind(suffix);
        if (at == std::string::npos || at <= name.size()) continue;
        const auto marker = readText(entry->path() / verifiedMarkerName);
        if (!marker || jsonText::trim(*marker).rfind(file.substr(at + suffix.size()), 0) != 0) continue;
        if (!checkUnpacked(entry->path(), false).empty()) continue;
        std::error_code timeError;
        const auto time = std::filesystem::last_write_time(entry->path() / verifiedMarkerName, timeError);
        if (newest && time <= newestTime) continue;
        const auto identity = readJson(entry->path() / manifestName);
        newest = Toolchain{entry->path(), file.substr(name.size() + 1, at - name.size() - 1), identity ? darwinHeadersOf(*identity) : true};
        newestTime = time;
    }
    // This engine uses it: named among its users, so an installation unpacking another version leaves it.
    if (newest && prepare) addOwner(newest->directory, installationOf(executableDirectory()));
    return newest;
}

// ---- Konjugate's compiler ----------------------------------------------------------------------------------------------------------------

// Zig builds its runtimes for a target the first time it builds anything for it, a minute or two: done once per Zig version and this
// computer's target, right after it is made ready, so a program's build does not wait without a word (src/main.mjs warmKonjugateZig).
void warmZig(const std::string& zig, const std::string& version) {
    const auto cache = pathOfUtf8(environmentText("ZIG_GLOBAL_CACHE_DIR"));
    const auto target = cppToolchain::zigHostTarget();
    const auto marker = cache / (".konjugate-warm-" + version + "-" + target);
    if (cache.empty() || pathExists(marker)) return;
    report("zig", "warming");
    std::error_code error;
    const auto directory = std::filesystem::temp_directory_path(error) / ("konjugateZigWarm-" + randomHex(6));
    std::filesystem::create_directories(directory, error);
    writeText(directory / "warm.cpp",
        "#include <string>\n#include <vector>\nextern \"C\" int warm() { std::vector<std::string> v{\"a\"}; try { throw 1; } catch (int) {} return int(v.size()); }\n");
    std::vector<std::string> arguments{"c++", "-target", target, "-std=c++20", "-O1", "-ffp-contract=on", "-shared"};
#ifndef _WIN32
    arguments.push_back("-fPIC");
#endif
    arguments.insert(arguments.end(), {utf8OfPath(directory / "warm.cpp"), "-o", utf8OfPath(directory / "warm.lib")});
    const auto built = cppToolchain::runProgram(zig, arguments, directory);
    if (built.success) {
        std::filesystem::create_directories(cache, error);
        writeText(marker, isoNow() + "\n");
    } else {
        std::cerr << "Warming Konjugate's compiler failed: " << built.output.substr(0, 2000) << std::endl;
    }
    std::filesystem::remove_all(directory, error);
    report("zig", "ready");
}

// Konjugate's compiler ready for a build: its executable, with Zig's cache beside it (ZIG_GLOBAL_CACHE_DIR, unless one is set), as the app
// sets it for every compiler and engine it starts.
std::optional<std::string> readyZig(const std::filesystem::path& toolchains) {
    auto found = findToolchain("zig", toolchains, true);
    if (!found) return std::nullopt;
    if (environmentText("ZIG_GLOBAL_CACHE_DIR").empty()) setEnvironment("ZIG_GLOBAL_CACHE_DIR", utf8OfPath(toolchains / "zig-cache"));
    if (environmentText("ZIG_LOCAL_CACHE_DIR").empty()) setEnvironment("ZIG_LOCAL_CACHE_DIR", environmentText("ZIG_GLOBAL_CACHE_DIR"));
    const auto executable = utf8OfPath(executableIn(found->directory, "zig"));
    warmZig(executable, found->version);
    return executable;
}

bool runs(const std::string& program, const std::vector<std::string>& arguments) { return cppToolchain::runProgram(program, arguments).success; }

// This computer's own C++ compiler when one runs, else nothing (src/main.mjs detectComputerCompiler). On a Mac with no developer tools,
// xcrun finds nothing and /usr/bin/c++ is never run (it would offer to install them).
std::optional<std::string> probeComputerCompiler() {
#if defined(__APPLE__)
    const auto found = cppToolchain::runProgram("xcrun", {"-find", "clang++"});
    auto path = jsonText::trim(found.output);
    if (found.success && !path.empty() && path.find('\n') == std::string::npos) return path;
    return std::nullopt;
#elif defined(_WIN32)
    for (const auto& candidate : {std::string("cl.exe"),
             std::string("C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\VC\\Tools\\MSVC\\14.51.36231\\bin\\Hostx64\\x64\\cl.exe"),
             std::string("C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Tools\\MSVC\\14.40.33807\\bin\\Hostx64\\x64\\cl.exe")}) {
        const auto result = cppToolchain::runProgram(candidate, {"/?"});
        if (result.success || result.output.find("Microsoft") != std::string::npos) return candidate;
    }
    for (const auto& candidate : {"clang++", "g++", "c++"}) if (runs(candidate, {"--version"})) return std::string(candidate);
    return std::nullopt;
#else
    if (runs("c++", {"--version"})) return std::string("c++");
    return std::nullopt;
#endif
}

// ---- This computer's compiler and Python, remembered -----------------------------------------------------------------------------------
//
// Finding them runs a program each (xcrun -find clang++, python3 --version: 15 to 25 ms on a Mac), which the app did once in its main
// process and kept. The engine starts afresh for every run, so it keeps what it found in the cache folder (computerToolchains.json), with
// what would change the answer: the PATH, the developer folders a Mac's xcrun and its /usr/bin shims choose from (DEVELOPER_DIR,
// xcode-select's link, Xcode's and the command line tools' usr/bin), and the found program itself, by its real path, time and size.
// Anything different, and it is looked for again. A program not found is not remembered, so one installed since is found on the next run.

std::string fileIdentity(const std::filesystem::path& path) {
    std::error_code error;
    const auto real = std::filesystem::canonical(path, error);
    if (error) return {};
    const auto size = std::filesystem::is_regular_file(real, error) ? std::filesystem::file_size(real, error) : 0;
    if (error) return {};
    const auto time = std::filesystem::last_write_time(real, error);
    if (error) return {};
    return utf8OfPath(real) + "|" + std::to_string(static_cast<long long>(time.time_since_epoch().count())) + "|" + std::to_string(size);
}

// A program named without a folder as the PATH finds it (the first there that is a file), or the path it was given; empty when none.
std::filesystem::path programOnPath(const std::string& program) {
    const auto given = pathOfUtf8(program);
    std::error_code error;
    if (given.has_parent_path()) return std::filesystem::is_regular_file(given, error) ? given : std::filesystem::path();
#ifdef _WIN32
    const char separator = ';';
    const std::vector<std::string> suffixes{"", ".exe"};
#else
    const char separator = ':';
    const std::vector<std::string> suffixes{""};
#endif
    const auto path = environmentText("PATH");
    std::size_t start = 0;
    while (start <= path.size()) {
        const auto end = std::min(path.find(separator, start), path.size());
        const auto folder = path.substr(start, end - start);
        start = end + 1;
        if (folder.empty()) continue;
        for (const auto& suffix : suffixes) {
            const auto candidate = pathOfUtf8(folder) / pathOfUtf8(program + suffix);
            if (std::filesystem::is_regular_file(candidate, error)) return candidate;
        }
    }
    return {};
}

// What, besides the program found, would change what a probe finds.
std::string probeEnvironment() {
    std::string key = environmentText("PATH");
#ifdef __APPLE__
    // The folder xcode-select chose (its link, when it wrote one; with none, xcrun takes Xcode's if there is one, else the command line
    // tools'), and both of those: one installed, removed or updated changes its usr/bin.
    std::error_code error;
    const auto link = std::filesystem::read_symlink("/var/db/xcode_select_link", error);
    key += "\n" + environmentText("DEVELOPER_DIR") + "\n" + (error ? std::string() : utf8OfPath(link));
    if (!error) key += "\n" + fileIdentity(link / "usr" / "bin");
    for (const auto* developer : {"/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"}) {
        key += "\n" + fileIdentity(std::filesystem::path(developer) / "usr" / "bin");
    }
#endif
    return key;
}

std::optional<std::string> rememberedProbe(const std::string& kind, const std::filesystem::path& cache, const std::function<std::optional<std::string>()>& probe) {
    if (cache.empty()) return probe();
    const auto file = cache / "computerToolchains.json";
    const auto environment = probeEnvironment();
    auto remembered = readJson(file);
    if (!remembered || !remembered->isObject()) remembered = Value::object();
    if (const auto* entry = remembered->member(kind); entry && entry->isObject()) {
        const auto program = jsonText::stringOf(entry->member("program"));
        if (jsonText::stringOf(entry->member("environment")) == environment && !program.empty()) {
            const auto found = programOnPath(program);
            if (!found.empty() && fileIdentity(found) == jsonText::stringOf(entry->member("identity"))) return program;
        }
    }
    const auto found = probe();
    if (!found) return found;
    const auto identity = fileIdentity(programOnPath(*found));
    if (identity.empty()) return found;
    auto entry = Value::object();
    entry.set("program", Value::ofString(*found));
    entry.set("identity", Value::ofString(identity));
    entry.set("environment", Value::ofString(environment));
    remembered->set(kind, std::move(entry));
    // Written beside and moved into place, so a run reading it at the same time reads the old or the new, whole.
    std::error_code error;
    std::filesystem::create_directories(cache, error);
    const auto partial = cache / ("computerToolchains.json.partial-" + randomHex(6));
    try {
        writeText(partial, jsonText::stringify(*remembered, 4) + "\n");
        std::filesystem::rename(partial, file, error);
    } catch (const std::exception&) {
        // Not remembered: found again next time.
    }
    if (error) std::filesystem::remove(partial, error);
    return found;
}

std::optional<std::string> computerCompiler(const std::filesystem::path& cache) { return rememberedProbe("compiler", cache, probeComputerCompiler); }

// The compiler by the app's rule (src/konjugateCompiler.mjs chooseCppCompiler): the path set in Settings; else Konjugate's when chosen or,
// automatically, when this installation carries it (and on a Mac carries the macOS headers); else this computer's. Empty: the engine's own
// default (KONJUGATE_CXX, else the computer's), which the build names when it is missing. Konjugate's is made ready here.
std::string chooseCompiler(const Value& settings, const std::filesystem::path& toolchains, const std::filesystem::path& cache) {
    const auto* cpp = settings.member("cpp");
    const auto choice = cpp && cpp->isObject() ? jsonText::stringOf(cpp->member("choice")) : std::string();
    const auto* compilerPath = cpp && cpp->isObject() ? cpp->member("compilerPath") : nullptr;
    const auto path = compilerPath && compilerPath->isString() ? compilerPath->text : std::string();
    const auto choiceKnown = cpp && cpp->isObject() && cpp->member("choice") && cpp->member("choice")->isString();
    if (!path.empty() && (!choiceKnown || choice == "other" || choice.empty())) return path;
    const auto usable = [&] {
        const auto found = findToolchain("zig", toolchains, false);
#ifdef __APPLE__
        return found && found->darwinHeaders;
#else
        return found.has_value();
#endif
    };
    const auto konjugate = [&]() -> std::string {
        try {
            if (const auto zig = readyZig(toolchains)) return *zig;
        } catch (const ToolchainError& error) {
            report("zig", "failed", 0, 0, error.code);
            std::cerr << "Konjugate's compiler could not be prepared: " << error.what() << std::endl;
            return computerCompiler(cache).value_or("");
        }
        return computerCompiler(cache).value_or("");
    };
    if (choice == "konjugate") return usable() ? konjugate() : computerCompiler(cache).value_or("");
    if (choice == "computer") return computerCompiler(cache).value_or("");
    // Automatic: a compiler named by KONJUGATE_CXX (a developer's, or a CI job's) is kept, as the engine always took it.
    if (!environmentText("KONJUGATE_CXX").empty()) return {};
    if (usable()) return konjugate();
    return computerCompiler(cache).value_or("");
}

// ---- Konjugate's Python ----------------------------------------------------------------------------------------------------------------

std::filesystem::path environmentExecutable(const std::filesystem::path& environment) {
#ifdef _WIN32
    return environment / "Scripts" / "python.exe";
#else
    return environment / "bin" / "python3";
#endif
}

// Konjugate's environment (src/pythonToolchain.mjs createKonjugatePython): a virtual environment of Konjugate's Python in the toolchains
// folder, made the first time it is needed and made again when the Python it came from has moved (a new version unpacks elsewhere) or is
// gone; packages a person installs from Settings › Providers › Python go into it. Its interpreter.
std::string readyPython(const std::filesystem::path& toolchains) {
    std::optional<Toolchain> found;
    try {
        found = findToolchain("python", toolchains, true);
    } catch (const ToolchainError& error) {
        report("python", "failed", 0, 0, error.code);
        throw CodedError("pythonNotPrepared", std::string("Konjugate's Python could not be prepared: ") + error.what(), MessageArguments().text("reason", error.what()));
    }
    if (!found) return {};
    const auto base = utf8OfPath(executableIn(found->directory, "python"));
    const auto environment = toolchains / environmentFolderName;
    const auto executable = environmentExecutable(environment);
    const auto ready = [&] {
        const auto marker = readJson(environment / "konjugate.json");
        return marker && jsonText::stringOf(marker->member("base")) == base && jsonText::stringOf(marker->member("version")) == found->version && pathExists(executable);
    };
    if (ready()) return utf8OfPath(executable);
    // Made by one process at a time (engines of a cluster's array tasks sharing the toolchains folder, two windows, the app's own Settings:
    // src/pythonToolchain.mjs takes the same lock), and looked at again once the lock is held: another may have made it meanwhile. It is
    // made in a folder of its own and put in place whole, so no process ever runs from one half made, or has it taken away while it starts.
    std::error_code error;
    std::filesystem::create_directories(toolchains, error);
    try {
        Lock lock(toolchains / (std::string(environmentFolderName) + ".lock"));
        if (ready()) return utf8OfPath(executable);
        report("python", "environment");
        // What a process that held the lock before and was killed left: only the lock's holder makes them.
        {
            std::vector<std::filesystem::path> leftovers;
            const std::string partialPrefix = std::string(environmentFolderName) + ".partial-", oldPrefix = std::string(environmentFolderName) + ".old-";
            for (std::filesystem::directory_iterator entry(toolchains, error), end; !error && entry != end; entry.increment(error)) {
                const auto file = utf8OfPath(entry->path().filename());
                if (file.rfind(partialPrefix, 0) == 0 || file.rfind(oldPrefix, 0) == 0) leftovers.push_back(entry->path());
            }
            error.clear();
            for (const auto& path : leftovers) std::filesystem::remove_all(path, error);
        }
        const auto partial = std::filesystem::path(environment.string() + ".partial-" + randomHex(4));
        std::filesystem::remove_all(partial, error);
        const auto made = cppToolchain::runProgram(base, {"-I", "-m", "venv", "--without-scm-ignore-files", utf8OfPath(partial)});
        if (!made.success || !pathExists(environmentExecutable(partial))) {
            std::filesystem::remove_all(partial, error);
            const auto reason = jsonText::trim(made.output).empty() ? std::string("venv failed") : jsonText::trim(made.output);
            report("python", "failed", 0, 0, "pythonEnvironment");
            throw CodedError("pythonNotPrepared", "Konjugate's Python could not be prepared: " + reason, MessageArguments().text("reason", reason));
        }
        auto written = Value::object();
        written.set("base", Value::ofString(base));
        written.set("version", Value::ofString(found->version));
        written.set("made", Value::ofString(isoNow()));
        writeText(partial / "konjugate.json", jsonText::stringify(written, 4) + "\n");
        // The one it replaces (made from a Python that has moved) is set aside first, then removed: a rename cannot land on a folder.
        const auto old = std::filesystem::path(environment.string() + ".old-" + randomHex(4));
        std::filesystem::rename(environment, old, error);
        error.clear();
        std::filesystem::rename(partial, environment, error);
        if (error) {
            std::filesystem::remove_all(partial, error);
            report("python", "failed", 0, 0, "pythonEnvironment");
            throw CodedError("pythonNotPrepared", "Konjugate's Python could not be prepared: its environment could not be put in place.",
                MessageArguments().text("reason", "its environment could not be put in place"));
        }
        std::filesystem::remove_all(old, error);
    } catch (const ToolchainError& failure) {
        report("python", "failed", 0, 0, failure.code);
        throw CodedError("pythonNotPrepared", std::string("Konjugate's Python could not be prepared: ") + failure.what(), MessageArguments().text("reason", failure.what()));
    }
    report("python", "ready");
    return utf8OfPath(executable);
}

// This computer's Python found on the PATH (src/main.mjs autoDetectPythonInterpreter).
std::optional<std::string> probeComputerPython() {
    for (const auto* candidate : {"python3", "python"}) if (runs(candidate, {"--version"})) return std::string(candidate);
    return std::nullopt;
}

std::optional<std::string> computerPython(const std::filesystem::path& cache) { return rememberedProbe("python", cache, probeComputerPython); }

// The Python by the app's rule (src/pythonToolchain.mjs choosePython): the path set in Settings; else Konjugate's unless this computer's is
// chosen, when this installation carries it (made ready here); else this computer's; else a bare python3, so the run says what is missing.
std::string choosePython(const Value& settings, const std::filesystem::path& toolchains, const std::filesystem::path& cache) {
    const auto* python = settings.member("python");
    const auto* interpreterPath = python && python->isObject() ? python->member("interpreterPath") : nullptr;
    const auto path = interpreterPath && interpreterPath->isString() ? jsonText::trim(interpreterPath->text) : std::string();
    if (!path.empty()) return path;
    const auto use = python && python->isObject() ? jsonText::stringOf(python->member("use")) : std::string();
    if (use != "computer" && findToolchain("python", toolchains, false)) {
        if (auto ready = readyPython(toolchains); !ready.empty()) return ready;
    }
    return computerPython(cache).value_or("python3");
}

// The app's Settings › Providers as the portable commands read them: KONJUGATE_PROVIDER_SETTINGS names the app's toolchains.json (the
// launcher passes it); none is automatic.
Value portableSettings() {
    const auto path = environmentText("KONJUGATE_PROVIDER_SETTINGS");
    if (path.empty()) return Value::object();
    auto read = readJson(pathOfUtf8(path));
    return read && read->isObject() ? *read : Value::object();
}

// A ptree of the app's settings (toolchainSettings in a run configuration) as the JSON they were.
Value settingsOf(const ptree& tree) {
    auto value = Value::object();
    for (const auto& [key, child] : tree) {
        if (child.empty()) value.set(key, Value::ofString(child.data()));
        else value.set(key, settingsOf(child));
    }
    return value;
}

// ---- The release's signed manifest (src/updateManifest.mjs) ---------------------------------------------------------------------------

// The release keys' public halves, as src/updateManifest.mjs releaseSigningPublicKeys holds them (tests/engine/toolchainCommands.mjs checks
// they are the same). KONJUGATE_RELEASE_PUBLIC_KEYS names a file of others, for testing a release's signing.
const char* const releaseSigningPublicKeys[] = {
    "-----BEGIN PUBLIC KEY-----\n"
    "MIGbMBAGByqGSM49AgEGBSuBBAAjA4GGAAQAI3Or1okpVoAczXfdXj+OB35MlPMJ\n"
    "/rS2iZKW570ItgNvryjzQYy3jb1kFUv6JnLdANJFviebRxmMirZQmO8GwFIArbY1\n"
    "S6dVXrDk8rKKmV8/bKKq4S+nCRdk4+SzF/Qdf1dsq+ct8pU8DAf7vwpAf5VLYwJO\n"
    "AOn4z8qr+HXivO5G8yg=\n"
    "-----END PUBLIC KEY-----\n",
    "-----BEGIN PUBLIC KEY-----\n"
    "MIIKMjALBglghkgBZQMEAxMDggohANmaoQ9g/a2Js1fUKXCFqs1WLPKKgaEJeV3J\n"
    "AmiGl9FpI3h3hhQIVQBSYUq0/EXQEjzSHCJkVeW8KCE8xE0Juk95zLS2QS5Cgc/H\n"
    "62LwJI3mQGv2/m5ikCVE62l/XqnR4crcZf/JlPuOcLIqtsaAa7m9hsvvsvcIp29E\n"
    "Y5MgQXNya63JQuaIWFuJyee0GmWWR1tlYw9Hw7ZWsltP3e3wk40411N/YUcQgw5t\n"
    "5aZRh3IYoTMcRnHRgX/I6pgk2FhJrKpVpOHotagTgsZhFE64EkZOgDV0+HgYI98R\n"
    "B72+8F/YPB8QDnX+wL35latGKHEHa3+PwIYZ2prCsTX8DZjD0uOVi1DAkX0GTj+t\n"
    "1x9pBvGeYhnMpx2zZcgPpGTOYv2Iy2bVSpfEt3oKHxiLbnUOhsjddQ/O2G/RqhPN\n"
    "US2bXTI2rabRmchuMtCjAgJ4Y09DT+57QDuCW5ML3gwgBcAoSwQPI1aP7NZXColz\n"
    "SY9ttuak3fC5R9Gpxdom04e5bSRIST6VVEKQW9t4BshlLYDmCs5h/xctMPiA1iEi\n"
    "JYlQ3NNq6Ftk5q12MGDMqKZ9GhMKjUqWFgxQpg/oX44zrdy0Wy0arij3srlCpmm5\n"
    "Z5qzpoUvAHsA3gWQdCDtFDU54VZtcQppigd9CH6R2t0Qf4unq/RFmbOngp7WLKDr\n"
    "szLmEtiUSb9bpXZJVNUr6w6TPx0hd0+XulbNAImWffWDazEYJC80YDqOy91wxsgA\n"
    "HqUxrqUAiFWJPDAjcrGjhZndFH3NwvVaDpTPbUh3FmQ79lvhn1+irxhWcfOufulw\n"
    "cW+LMN1Dd0Ini3zy9kdFW0/1syvcuXZqEB2yUjIW5qXN50ts6q0R8KcBuBuQzJAT\n"
    "Xkrot6za/oj3Lxde34PO8GWnxuhPMtYB5rkklBt9Z118VUPMZx0HRbaHAKuS+k9F\n"
    "gkmKlxh95oJsPAwN32jPkTM8rOS0SsHlXUpT1T1z9+W09KSterzNlidM+99FT95q\n"
    "19bRuCOMHIZ//0gnl1jH6vp5RUuzP0g/sDDBS1e/PNptZMmpB+XtpZfTPldT221s\n"
    "jHbzO0u/keSH+r623TL9s4Lzgv8Jag1NO0hO2iQLAGZ0p3deVdYRkjtczYrICxrg\n"
    "kYbtfwuUyQfaw+ghJ7Ln5jx2s0PKJtS86TVWMX/aHp2aLCzuLTEdPUsFKuBfEtQA\n"
    "4vCSxdJwYHkzEl6w215D8M6RGwN1KravM8P3SFrRtr+WGnfwVj1YbAxAaj360Mzu\n"
    "VPiPyiqOWGuAfztilsleIsXht6IBZQoBCm6uV0FTYfpYDp+q9w2wpDmzjPi/Hcmr\n"
    "h6aTj+xNCYoEgbfKhvRUy37ftB8Aa5ZssfzCQREplQP+ttbcGUQBZDvi+gAZIRpq\n"
    "4hzEOcFjvEwxoVbe6lHR8KPsh6ATcviNOvDjri0GIKzqzfvP/Hpu3xN6CWzZtLRN\n"
    "P3AiIzKT+/fAMC1h/jzKExE9sMUhnY6rsFiu7mt8ZFoMCYIWdkdCA/cPv8TvaZj4\n"
    "+EIB4rtKr97sBeosW9zooF/gYEZBSaoQG9SlgrzVrM3TWRWR9gJNksJ4BdPJ6Rwx\n"
    "HFmfthtGj8dO6zaXKFUUjipLtS5+/WiJ0sqXnvNGnSiY/y+H8VjCg5r7+tT2RAfK\n"
    "lHSWkrhSuyEMi98BEpUyrR8KNpD+3BWfeMgweMuhABHq3k1JHm8H+TTUyflcOhV5\n"
    "i1xO+WWoiZc2SLbAKZNmYcLW9fcZ4xl9D6OK7qeYehLPd5Spynt7/IdJWci8szlv\n"
    "Bf2KbgloCKAzY9xOpEtYE8OzTcMH+ym4vpAONvzuLCwGswfq4mEyQvPpIWYIho12\n"
    "o2YYdMtQFoBwC0KR47Mp3yF1wnH1mWTh+2j/T1HWXOtaCgO7+ppWQbaeYwcW9gWV\n"
    "g4F4cxoAdh/zdsrxbxJ21AOSE6V/ZEzSFKK1Kc0F9otRMWPuuwfD4M6fbxn26cQh\n"
    "JzfALKnpZWaGY0pJxbGFuW9cCiClklh6v57gdGNItdJhth8vF7H4Gbckg3r16jh7\n"
    "qkk83rkS2DIkmTNABlPQTZRZV/Irsa9z5iN0dskXrh4k7RE9m5qJLQOb5NaJeq+c\n"
    "Q/2BI1LeV40A5F9OkRSyEUIbFiRzE/5y9gTrz3vUtavkpHXbFrvWgb52AI7BE4Eh\n"
    "WX/0w2fJF+n69s+1GK3BdoF5tNE/j0IbF6F2gcUayJNCO5OdNNjpjr0teacae2ZJ\n"
    "V1cbFDnI2j+jrfTa44bnarfkiThMiBYkxY584b/djSc+fu8OwnI6RIffKCZiUdaj\n"
    "GeEzZ9ayxKknTEeAdK6nJdcGWBUU582wbVf/ZfKfEWaWJU0RBREeGLnXQp6XPqOr\n"
    "IrwzMZbZI/mjjwWx8iD0KEv1BxOtlnmc4vuyI/ZZ2OzdYCYr11UYF54TOCl/KMtd\n"
    "jFDwi3OKRlf9p6/K/UtkStFZia9IFcIQO+cuLj/VJhEk+OIMvOlWZYtqdjpcYQdG\n"
    "HKP3T1frAHUzpWfp1+UwKGhfIQTBSaKiwRZDkdKJaRXCSkDlmU+9qIwCVf4F1qBT\n"
    "6KtgiVS46r3r9LTYVdZi4Y9TEpM93PTwf0WwiA3+3HGS9qET0CvHTxvxbaRuEpoh\n"
    "nXsvuPA1vCEJ4RWFqxWW0M0bV7Js0iTe+OK3FXL63R7gUfXmzbeWW8npPCvZbnfj\n"
    "djGWDK1qsN704oYPUIq0swkL3d32Cw8H/K8E22nT2a/I3JgO5a76LXBUAH0VtxDB\n"
    "JEyAZm9RCLiCkIIBrI0ECsNGerAPJiIueKNc4mQzx3WZw6vh+b2gMgcUMPxynz+l\n"
    "90v52J118UmfBN7w66kVvAq+2tvN3E/CHSy0LAC+yAiZh8sPwlTGljKfQydzIYnO\n"
    "oWDkEfSYloow6M1IvxMWwpB3ct7zRcKnp2vAsx6Zlfu7pXonPaKPBGZ8vYFPqckq\n"
    "Kc1p63dyxiXViyia6z9YQ5ov/ygF5+jD9HGeaz5LbETceYFkDXauFh3EetKSaORg\n"
    "B2/Uf177wRvCHj5Wgqf01KAgRlijfgfEbPJgzSIfPf4FPR60ENoyYV1JsQQKY3LJ\n"
    "I2luI9t4Xrr7qt936Z43gEIqc+LYc1YqVNJ2XTt7ts9NHgdFtj1dd7Ipzqu8lqyK\n"
    "hOqY+ucjpJw/h7qDugqGTgs5o3iXsQqlzDkFMZsk4NfhSZVzj3IipU8ZZq4zDJAv\n"
    "z+luTglX6OuDZlYHmXsCagx+rJJdFqreAc3Nh3rVkOGkUna0vsgME3uVfPbKm9WR\n"
    "/3yo57amJoHweHYZ9PYnZKddUjVQXJ8msl49efzOZgEfEbAdOFxLfvSTLG+BiUFm\n"
    "OEn8ysYqvrrXgkKWic+CPGvTYQ1rOZWW2n3jkprququLmeE6MwPEpymGo2OU5luQ\n"
    "MtBFVJ3wDT569UN3rc6fvuJamKJBx97VbzePsTocSpBsodkL7TdXo4DNyrGX9BZW\n"
    "mitw2xEr6E0yJLUL3Q85GTHuv/YVkg==\n"
    "-----END PUBLIC KEY-----\n",
};

std::vector<std::string> publicKeyTexts() {
    const auto path = environmentText("KONJUGATE_RELEASE_PUBLIC_KEYS");
    if (path.empty()) return {std::begin(releaseSigningPublicKeys), std::end(releaseSigningPublicKeys)};
    const auto text = readText(pathOfUtf8(path)).value_or("");
    std::vector<std::string> keys;
    const std::string begin = "-----BEGIN PUBLIC KEY-----", end = "-----END PUBLIC KEY-----";
    for (std::size_t at = text.find(begin); at != std::string::npos; at = text.find(begin, at + 1)) {
        const auto stop = text.find(end, at);
        if (stop == std::string::npos) break;
        keys.push_back(text.substr(at, stop + end.size() - at) + "\n");
    }
    return keys;
}

std::string base64Decoded(const std::string& text) {
    std::string clean;
    for (const char character : text) if (!std::isspace(static_cast<unsigned char>(character))) clean += character;
    if (clean.empty() || clean.size() % 4 != 0) return {};
    std::string out(clean.size() / 4 * 3, '\0');
    const auto length = EVP_DecodeBlock(reinterpret_cast<unsigned char*>(out.data()), reinterpret_cast<const unsigned char*>(clean.data()), static_cast<int>(clean.size()));
    if (length < 0) return {};
    std::size_t padding = 0;
    if (clean.back() == '=') ++padding;
    if (clean.size() > 1 && clean[clean.size() - 2] == '=') ++padding;
    out.resize(static_cast<std::size_t>(length) - padding);
    return out;
}

std::string algorithmOf(EVP_PKEY* key) {
    if (EVP_PKEY_is_a(key, "EC")) {
        char curve[64] = {};
        std::size_t length = 0;
        if (EVP_PKEY_get_utf8_string_param(key, "group", curve, sizeof curve, &length) == 1 && std::string(curve) == "secp521r1") return "ecdsa-p521-sha512";
        return {};
    }
    if (EVP_PKEY_is_a(key, "ML-DSA-87")) return "ml-dsa-87";
    return {};
}

bool verifyWith(const std::string& algorithm, EVP_PKEY* key, const std::string& digest, const std::string& signature) {
    std::string der;
    if (algorithm == "ecdsa-p521-sha512") {
        // r || s (IEEE P1363), as the app signs, turned into the DER OpenSSL checks.
        if (signature.size() != 132) return false;
        ECDSA_SIG* sig = ECDSA_SIG_new();
        BIGNUM* r = BN_bin2bn(reinterpret_cast<const unsigned char*>(signature.data()), 66, nullptr);
        BIGNUM* s = BN_bin2bn(reinterpret_cast<const unsigned char*>(signature.data()) + 66, 66, nullptr);
        ECDSA_SIG_set0(sig, r, s);
        unsigned char* encoded = nullptr;
        const int length = i2d_ECDSA_SIG(sig, &encoded);
        if (length > 0) der.assign(reinterpret_cast<char*>(encoded), static_cast<std::size_t>(length));
        OPENSSL_free(encoded);
        ECDSA_SIG_free(sig);
        if (der.empty()) return false;
    }
    EVP_MD_CTX* context = EVP_MD_CTX_new();
    const bool ecdsa = algorithm == "ecdsa-p521-sha512";
    bool holds = EVP_DigestVerifyInit_ex(context, nullptr, ecdsa ? "SHA512" : nullptr, nullptr, nullptr, key, nullptr) == 1;
    const auto& checked = ecdsa ? der : signature;
    holds = holds && EVP_DigestVerify(context, reinterpret_cast<const unsigned char*>(checked.data()), checked.size(),
        reinterpret_cast<const unsigned char*>(digest.data()), digest.size()) == 1;
    EVP_MD_CTX_free(context);
    return holds;
}

// The release's manifest once both its signatures hold for keys of the release's (src/updateManifest.mjs verifyUpdateManifest), and it is
// for this version; else a thrown ToolchainError ("signature") saying what failed.
Value verifiedManifest(const std::string& manifestBytes, const std::string& signatureBytes, const std::string& version) {
    Value signature, manifest;
    try {
        signature = jsonText::parse(signatureBytes);
        manifest = jsonText::parse(manifestBytes);
    } catch (const std::exception&) {
        throw ToolchainError("signature", "The release's signature or manifest is not readable.");
    }
    if (jsonText::stringOf(signature.member("format")) != "konjugate-update-signature" || !signature.member("formatVersion") || signature.member("formatVersion")->number != 1) {
        throw ToolchainError("signature", "The release's signature is not one this version reads.");
    }
    unsigned char digestBytes[EVP_MAX_MD_SIZE];
    unsigned int digestLength = 0;
    EVP_Digest(manifestBytes.data(), manifestBytes.size(), digestBytes, &digestLength, EVP_sha512(), nullptr);
    const std::string digest(reinterpret_cast<char*>(digestBytes), digestLength);
    if (jsonText::stringOf(signature.member("digest")) != "sha512:" + hex(digestBytes, digestLength)) {
        throw ToolchainError("signature", "The release's signature is for another manifest.");
    }
    std::vector<std::pair<std::string, EVP_PKEY*>> keys;
    for (const auto& text : publicKeyTexts()) {
        BIO* bio = BIO_new_mem_buf(text.data(), static_cast<int>(text.size()));
        EVP_PKEY* key = PEM_read_bio_PUBKEY(bio, nullptr, nullptr, nullptr);
        BIO_free(bio);
        if (key) keys.emplace_back(algorithmOf(key), key);
    }
    std::string failure;
    for (const std::string algorithm : {"ecdsa-p521-sha512", "ml-dsa-87"}) {
        const Value* entry = nullptr;
        if (const auto* signatures = signature.member("signatures"); signatures && signatures->isArray()) {
            for (const auto& candidate : signatures->items) if (jsonText::stringOf(candidate.member("algorithm")) == algorithm) { entry = &candidate; break; }
        }
        if (!entry || !entry->member("signature") || !entry->member("signature")->isString()) { failure = "The release has no " + algorithm + " signature."; break; }
        const auto bytes = base64Decoded(entry->member("signature")->text);
        const bool holds = std::any_of(keys.begin(), keys.end(), [&](const auto& key) { return key.first == algorithm && verifyWith(algorithm, key.second, digest, bytes); });
        if (!holds) { failure = "The release's " + algorithm + " signature is not Konjugate's."; break; }
    }
    for (auto& key : keys) EVP_PKEY_free(key.second);
    if (!failure.empty()) throw ToolchainError("signature", failure);
    if (jsonText::stringOf(manifest.member("format")) != "konjugate-update-manifest" || !manifest.member("formatVersion") || manifest.member("formatVersion")->number != 1 ||
        !manifest.member("files") || !manifest.member("files")->isObject()) {
        throw ToolchainError("signature", "The release's manifest is not one this version reads.");
    }
    if (jsonText::stringOf(manifest.member("version")) != version) {
        throw ToolchainError("signature", "The release's manifest is for " + jsonText::stringOf(manifest.member("version")) + ", not " + version + ".");
    }
    return manifest;
}

[[noreturn]] void finish(int status) {
    std::cout.flush();
    std::cerr.flush();
    exitImmediately(status);
}

}

std::string platformKey() {
#if defined(__APPLE__)
    const std::string platform = "darwin";
#elif defined(_WIN32)
    const std::string platform = "win32";
#else
    const std::string platform = "linux";
#endif
#if defined(__aarch64__) || defined(_M_ARM64)
    return platform + "-arm64";
#else
    return platform + "-x64";
#endif
}

bool textNames(std::string_view text, std::string_view word) {
    // Looked for from the word's second letter, its first checked before it: string_view::find looks for the letter it starts from with
    // memchr, and a model is full of quotes and p's (from the quote, "cpp" took 46 ms over a 30 MB model; from the y, "python" takes 2).
    // (A Boyer-Moore-Horspool search, std::boyer_moore_horspool_searcher in libc++, took 20 ms for each.)
    if (word.size() < 2) return text.find(word) != std::string_view::npos;
    const auto rest = word.substr(1);
    for (auto at = text.find(rest, 1); at != std::string_view::npos; at = text.find(rest, at + 1)) {
        if (text[at - 1] == word.front()) return true;
    }
    return false;
}

Needs needsOfText(const ptree& document, std::string_view text) {
    const bool mentionsPython = textNames(text, "python");
    if (textNames(text, "\"cpp\"")) return needsOf(document, mentionsPython);
    Needs needs;
    needs.python = mentionsPython;
    return needs;
}

Needs needsOf(const ptree& document, bool mentionsPython) {
    Needs needs;
    needs.python = mentionsPython;
    std::vector<const ptree*> pending{&document};
    while (!pending.empty() && !needs.cpp) {
        const auto* tree = pending.back();
        pending.pop_back();
        const auto kind = tree->get_child_optional("kind");
        if (kind && kind->empty() && kind->data() == "cpp" && tree->get_child_optional("source")) needs.cpp = true;
        for (const auto& [key, child] : *tree) if (!child.empty()) pending.push_back(&child);
    }
    if (const auto nodes = document.get_child_optional("nodes")) {
        for (const auto& [key, node] : *nodes) {
            if (node.get<std::string>("implementation.kind", "") == "cpp") needs.inProcessNodeProvider = true;
        }
    }
    return needs;
}

void completeProviders(ptree& providers, const RunFolders& folders, const Needs& needs, bool choose) {
    // The engine's own SDK, as the app named it (cppProviderSdkPath, pythonProviderSdkPath).
    if (const auto sdk = engineSdkDirectory(); !sdk.empty()) {
        if (providers.get<std::string>("cpp.sdkPath", "").empty()) providers.put("cpp.sdkPath", utf8OfPath(sdk));
        if (providers.get<std::string>("python.sdkPath", "").empty() && pathExists(sdk / "sdk" / "python")) providers.put("python.sdkPath", utf8OfPath(sdk / "sdk" / "python"));
    }
    // The library, which the programs of the FMUs it holds name their files relative to (fmuResolution.cpp; KONJUGATE_FMU_DIRECTORY).
    if (providers.get<std::string>("fmuDirectory", "").empty() && !folders.library.empty()) providers.put("fmuDirectory", utf8OfPath(folders.library));
    Value settings = Value::object();
    if (const auto given = providers.get_child_optional("toolchainSettings")) {
        settings = settingsOf(*given);
        providers.erase("toolchainSettings");
        choose = true;
    } else if (choose) {
        settings = portableSettings();
    }
    if (!choose) return;
    // Execution mode (buildProvidersConfiguration): the run's own, else KONJUGATE_PROVIDER_EXECUTION_MODE, else the Settings choice, else
    // shared memory, or in process for a node's C++ program, which has no worker.
    if (providers.get<std::string>("executionMode", "").empty()) {
        auto mode = environmentText("KONJUGATE_PROVIDER_EXECUTION_MODE");
        if (mode.empty()) mode = jsonText::stringOf(settings.member("executionMode")) == "undefined" ? std::string() : jsonText::stringOf(settings.member("executionMode"));
        if (mode.empty()) mode = needs.inProcessNodeProvider ? "inProcess" : "sharedMemoryWorker";
        providers.put("executionMode", mode);
    }
    if (providers.get<std::string>("buildDirectory", "").empty() && !folders.cache.empty()) {
        // A cache someone else may write in is not built in (a library put there would be loaded as this user's), and it is pruned by
        // last use (runFolders.hpp).
        requireOwnCache(folders.cache);
        pruneCache(folders.cache);
        providers.put("buildDirectory", utf8OfPath(folders.cache / "programs"));
    }
    if (needs.cpp && providers.get<std::string>("cpp.compiler", "").empty()) {
        if (const auto compiler = chooseCompiler(settings, folders.toolchains, folders.cache); !compiler.empty()) providers.put("cpp.compiler", compiler);
    }
    if (needs.python && providers.get<std::string>("python.interpreter", "").empty()) providers.put("python.interpreter", choosePython(settings, folders.toolchains, folders.cache));
}

std::string chosenCppCompiler(const RunFolders& folders) { return chooseCompiler(portableSettings(), folders.toolchains, folders.cache); }

// The app's resolveCppCompiler with its source `settings` or `konjugate` (src/konjugateCompiler.mjs chooseCppCompiler): the path set in
// Settings › Providers, else Konjugate's own when it is the choice (or, automatically, when it is there) and could be made ready; a compiler
// named by KONJUGATE_CXX, automatically, as the engine's builds always took it. Empty for this computer's own, found as it is found.
std::string settingsCppCompiler(const RunFolders& folders) {
    const auto settings = portableSettings();
    const auto* cpp = settings.member("cpp");
    const auto choice = cpp && cpp->isObject() ? jsonText::stringOf(cpp->member("choice")) : std::string();
    const auto* compilerPath = cpp && cpp->isObject() ? cpp->member("compilerPath") : nullptr;
    const auto path = compilerPath && compilerPath->isString() ? compilerPath->text : std::string();
    if (!path.empty() && (choice == "other" || choice.empty())) return path;
    if (choice == "computer") return {};
    if (choice != "konjugate" && !environmentText("KONJUGATE_CXX").empty()) return environmentText("KONJUGATE_CXX");
    const auto found = findToolchain("zig", folders.toolchains, false);
#ifdef __APPLE__
    const bool usable = found && found->darwinHeaders;
#else
    const bool usable = found.has_value();
#endif
    if (!usable) return {};
    try {
        return readyZig(folders.toolchains).value_or("");
    } catch (const ToolchainError& error) {
        report("zig", "failed", 0, 0, error.code);
        std::cerr << "Konjugate's compiler could not be prepared: " << error.what() << std::endl;
        return {};
    }
}

void installCommand(int argc, char** argv) {
    const std::string usage = invokedName() + " toolchains install [--python] [--zig] [--toolchains <dir>]";
    std::set<std::string> names;
    for (int index = 3; index < argc; ++index) {
        const std::string token = argv[index];
        if (token == "--python") names.insert("python");
        else if (token == "--zig") names.insert("zig");
        else if (token == "--toolchains" && index + 1 < argc) ++index;
        else {
            std::cerr << "INVALID_USAGE: toolchains install does not take " << token << ". Usage: " << usage << '\n';
            finish(64);
        }
    }
    if (argc < 3 || std::string(argv[2]) != "install") {
        std::cerr << "INVALID_USAGE: Usage: " << usage << '\n';
        finish(64);
    }
    if (names.empty()) names = {"python", "zig"};
    const auto folders = runFoldersFrom(argc, argv);
    const std::string version = KONJUGATE_VERSION;
    if (folders.toolchains.empty()) {
        std::cerr << "INVALID_USAGE: No toolchains folder is known here; name one with --toolchains. Usage: " << usage << '\n';
        finish(64);
    }
    try {
        std::error_code error;
        std::filesystem::create_directories(folders.toolchains / "downloads", error);
        const auto downloads = folders.toolchains / "downloads";
        // The release's signed manifest, fetched afresh each time (into a name of its own: two installs at once never read each other's).
        const auto fetched = [&](const std::string& file) {
            const auto path = downloads / (file + ".partial-" + randomHex(4));
            const auto run = cppToolchain::runProgram("curl", curlArguments(releaseUrl() + "/" + file, path));
            if (!run.success) {
                std::filesystem::remove(path, error);
                throw ToolchainError("download", "Downloading " + releaseUrl() + "/" + file + " failed: " + jsonText::trim(run.output));
            }
            auto text = readText(path).value_or("");
            std::filesystem::remove(path, error);
            return text;
        };
        const auto manifest = verifiedManifest(fetched("update-manifest.json"), fetched("update-manifest.sig.json"), version);
        for (const auto& name : names) {
            const std::regex pattern("^" + name + "-([^-]+)-" + platformKey() + "\\.tar\\.zst$");
            const Value* listed = nullptr;
            std::string file, toolchainVersion;
            for (const auto& [candidate, entry] : manifest.member("files")->members) {
                std::smatch match;
                if (std::regex_match(candidate, match, pattern)) { listed = &entry; file = candidate; toolchainVersion = match[1].str(); break; }
            }
            if (!listed) {
                std::cerr << "TOOLCHAIN_NOT_IN_RELEASE: Konjugate " << version << "'s release has no " << displayName(name) << " for " << platformKey() << ".\n";
                finish(3);
            }
            const auto size = listed->member("size") ? listed->member("size")->number : 0;
            const auto sha512 = jsonText::stringOf(listed->member("sha512"));
            const auto archive = downloads / pathOfUtf8(file);
            if (static_cast<double>(sizeOf(archive)) != size || digestOfFile(archive, EVP_sha512()) != sha512) {
                std::cout << "Downloading " << file << " (" << static_cast<long long>(size / 1e6) << " MB)..." << std::endl;
                downloadChecked(releaseUrl() + "/" + file, archive, size, sha512, EVP_sha512(), name);
            }
            const auto sha256 = digestOfFile(archive, EVP_sha256());
            const auto directory = unpackedDirectory(folders.toolchains, name, toolchainVersion, sha256);
            const auto owner = installationOf(executableDirectory());
            if (isReady(directory, sha256)) {
                addOwner(directory, owner);
                std::cout << displayName(name) << " " << toolchainVersion << " is installed in " << utf8OfPath(directory) << "." << std::endl;
                continue;
            }
            Lock lock(folders.toolchains / (name + ".lock"));
            // Another install may have unpacked it (and removed the archive) while this one waited for the lock.
            if (isReady(directory, sha256)) {
                addOwner(directory, owner);
                std::cout << displayName(name) << " " << toolchainVersion << " is installed in " << utf8OfPath(directory) << "." << std::endl;
                continue;
            }
            if (digestOfFile(archive, EVP_sha256()) != sha256) throw ToolchainError("download", "The archive " + utf8OfPath(archive) + " changed while waiting to unpack it.");
            unpackChecked(archive, folders.toolchains, name, directory, sha256, {}, 0, 0, owner);
            std::filesystem::remove(archive, error);
            std::cout << "Installed " << displayName(name) << " " << toolchainVersion << " in " << utf8OfPath(directory) << "." << std::endl;
        }
    } catch (const ToolchainError& error) {
        const bool failedDownload = error.code == "download" && !error.damaged;
        const std::string code = error.code == "signature" ? "SIGNATURE_INVALID" : failedDownload ? "DOWNLOAD_FAILED"
            : error.code == "busy" ? "TOOLCHAIN_BUSY" : "TOOLCHAIN_DAMAGED";
        std::cerr << code << ": " << error.what() << '\n';
        finish(failedDownload || error.code == "busy" ? 5 : 3);
    } catch (const std::exception& error) {
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        finish(5);
    }
    finish(0);
}

}
