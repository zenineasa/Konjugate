/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "boundedJsonCallbacks.hpp"
#include "commandLine.hpp"
#include "portableCommands.hpp"
#include "documentPreparation.hpp"
#include "engineProtocol.pb.h"
#include "fmuResolution.hpp"
#include "konjugate/processExit.hpp"
#include "messageArguments.hpp"
#include "modelValidator.hpp"
#include "pluginResolution.hpp"
#include "projectContainer.hpp"
#include "resultWriter.hpp"
#include "runFolders.hpp"
#include "simulationRunner.hpp"
#include "toolchains.hpp"
#include "validationReport.hpp"
#include "wholeModelIntegration.hpp"
#include <boost/property_tree/json_parser.hpp>
#include <zlib.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <limits>
#include <map>
#include <optional>
#include <random>
#include <set>
#include <sstream>
#include <stdexcept>

#if defined(_WIN32)
#include <process.h>
#else
#include <cerrno>
#include <csignal>
#include <sys/types.h>
#include <unistd.h>
#endif
#ifndef KONJUGATE_VERSION
#define KONJUGATE_VERSION ""
#endif

namespace konjugate {
namespace portable {

using jsonText::Value;
using boost::property_tree::ptree;

// ---- Refusals ------------------------------------------------------------------------------------------------------------------------

Value valuesOf(std::initializer_list<std::pair<const char*, std::string>> entries) {
    auto values = Value::object();
    for (const auto& [key, text] : entries) values.set(key, Value::ofString(text));
    return values;
}

[[noreturn]] void refuse(const std::string& code, const std::string& message, Value values, int exitStatus) {
    throw Refusal(code, message, std::move(values), exitStatus);
}

// A name of its own beside `path` for writing it before putting it in place: two writers of one file never write into each other's, and
// nothing made there beforehand under a name one could guess is written through. `<name>.tmp-<random>-<process>-<count>`: the writer's
// process is named, so one a killed engine left can be told from one being written (batchRuns.cpp sweeps a batch folder's).
std::filesystem::path temporaryBeside(const std::filesystem::path& path) {
    static std::atomic<std::uint64_t> counter{0};
    std::random_device device;
    std::ostringstream suffix;
#if defined(_WIN32)
    const auto process = static_cast<long long>(::_getpid());
#else
    const auto process = static_cast<long long>(::getpid());
#endif
    suffix << ".tmp-" << std::hex << ((static_cast<std::uint64_t>(device()) << 32) ^ device()) << std::dec << "-" << process << "-" << counter++;
    return std::filesystem::path(path.native() + std::filesystem::path(suffix.str()).native());
}

namespace {

// The bytes written to a file of their own beside `path`, which is returned; none is left when the writing fails.
std::filesystem::path writtenBeside(const std::filesystem::path& path, const std::string& bytes) {
    const auto temporary = temporaryBeside(path);
    std::ofstream stream(temporary, std::ios::binary | std::ios::trunc);
    if (!stream) throw std::runtime_error("the file could not be created");
    stream.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    stream.close();
    if (!stream) {
        std::error_code ignored;
        std::filesystem::remove(temporary, ignored);
        throw std::runtime_error("the file could not be written");
    }
    return temporary;
}

void putInPlace(const std::filesystem::path& temporary, const std::filesystem::path& path) {
    std::error_code error;
    std::filesystem::rename(temporary, path, error);
    if (error) {
        std::filesystem::remove(path, error);
        std::filesystem::rename(temporary, path, error);
        if (error) {
            std::filesystem::remove(temporary, error);
            throw std::runtime_error("the file could not be put in place");
        }
    }
}

}  // namespace

void writeFileAtomically(const std::filesystem::path& path, const std::string& bytes) {
    putInPlace(writtenBeside(path, bytes), path);
}

// ---- Arguments ------------------------------------------------------------------------------------------------------------------------

bool endsWithJson(const std::string& path) {
    if (path.size() < 5) return false;
    auto extension = path.substr(path.size() - 5);
    std::transform(extension.begin(), extension.end(), extension.begin(), [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
    return extension == ".json";
}

bool hasKjtExtension(const std::filesystem::path& path) {
    auto extension = path.extension().string();
    std::transform(extension.begin(), extension.end(), extension.begin(), [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
    return extension == ".kjt";
}

struct Arguments {
    int argc = 0;
    char** argv = nullptr;
    std::string command;
    std::string project;
    std::map<std::string, std::string> values;
    std::set<std::string> switches;
    std::optional<std::string> value(const std::string& name) const {
        const auto found = values.find(name);
        return found == values.end() ? std::nullopt : std::optional<std::string>(found->second);
    }
};

std::string runUsage() {
    return invokedName() + " run <project.kjt> [--configuration <name|id|file.json>] [--target-time <seconds>] [--record-array-parts] "
           "[--output-csv <file>] [--output-kjt <file>] [--report <file.json>] [--no-fmus | --build-fmus] [--library <dir>] [--toolchains <dir>] [--cache <dir>]";
}
std::string validateUsage() {
    return invokedName() + " validate <project.kjt> [--report <file.json>] [--no-fmus | --build-fmus] [--library <dir>] [--toolchains <dir>] [--cache <dir>]";
}

// As the app's --cli splits them (src/cliArgs.mjs): `--name value`, a switch that takes no value (--record-array-parts, --no-fmus,
// --build-fmus) anywhere, and the project. What the command does not take is refused, so a mistyped option is never quietly left out.
Arguments parseArguments(int argc, char** argv) {
    Arguments arguments;
    arguments.argc = argc;
    arguments.argv = argv;
    arguments.command = argv[1];
    const bool run = arguments.command == "run";
    // The library, toolchains and cache folders (runFolders.hpp) are taken by both, read by runFoldersFrom.
    const std::set<std::string> valued = run ? std::set<std::string>{"configuration", "target-time", "output-csv", "output-kjt", "report", "library", "toolchains", "cache"}
                                             : std::set<std::string>{"report", "library", "toolchains", "cache"};
    // --no-fmus refuses any project with an FMU node; --build-fmus builds an FMU from its sources where it has no binary for this computer (fmuResolution.hpp).
    const std::set<std::string> switches = run ? std::set<std::string>{"record-array-parts", "no-fmus", "build-fmus"} : std::set<std::string>{"no-fmus", "build-fmus"};
    const auto usage = run ? runUsage() : validateUsage();
    std::vector<std::string> positionals;
    for (int index = 2; index < argc; ++index) {
        const std::string token = argv[index];
        if (token.rfind("--", 0) != 0) {
            positionals.push_back(token);
            continue;
        }
        const auto name = token.substr(2);
        if (switches.contains(name)) {
            arguments.switches.insert(name);
        } else if (valued.contains(name)) {
            if (index + 1 >= argc || std::string(argv[index + 1]).rfind("--", 0) == 0) {
                refuse("INVALID_USAGE", token + " needs a value. Usage: " + usage, valuesOf({{"option", token}}), exitUsage);
            }
            arguments.values[name] = argv[++index];
        } else {
            refuse("INVALID_USAGE", arguments.command + " does not take " + token + ". Usage: " + usage, valuesOf({{"option", token}}), exitUsage);
        }
    }
    if (arguments.switches.contains("no-fmus") && arguments.switches.contains("build-fmus")) {
        refuse("INVALID_USAGE", "--no-fmus and --build-fmus cannot be given together. Usage: " + usage, valuesOf({{"option", "--build-fmus"}}), exitUsage);
    }
    if (positionals.empty()) refuse("INVALID_USAGE", arguments.command + " needs a project. Usage: " + usage, Value::object(), exitUsage);
    if (positionals.size() > 1) {
        refuse("INVALID_USAGE", arguments.command + " takes one project, not \"" + positionals[1] + "\" as well. Usage: " + usage,
            valuesOf({{"argument", positionals[1]}}), exitUsage);
    }
    arguments.project = positionals.front();
    return arguments;
}

// ---- Reading the project --------------------------------------------------------------------------------------------------------------

OpenedProject openOrRefuse(const std::string& path) {
    if (!hasKjtExtension(path)) {
        refuse("UNSUPPORTED_FILE_FORMAT", "Could not read or decode \"" + path + "\": only .kjt project files are supported.", valuesOf({{"path", path}}), exitInvalidInput);
    }
    const auto password = std::getenv("KONJUGATE_PASSWORD");
    try {
        return openProject(path, password ? password : "");
    } catch (const ContainerError& error) {
        const bool credentials = error.code == "PASSWORD_REQUIRED" || error.code == "DECRYPTION_FAILED" || error.code == "UNSUPPORTED_ENCRYPTION";
        refuse(error.code, "Could not read or decode \"" + path + "\": " + error.what(), valuesOf({{"path", path}}), credentials ? exitCredentials : exitInvalidInput);
    }
}

ptree parsedTree(const std::string& json) {
    // Boost's own JSON parser run straight over the text, as main.cpp reads a model.
    using Callbacks = BoundedJsonCallbacks<ptree>;
    Callbacks callbacks;
    boost::property_tree::json_parser::detail::encoding<char> encoding;
    boost::property_tree::json_parser::detail::read_json_internal(json.cbegin(), json.cend(), encoding, callbacks, std::string{});
    ptree document;
    document.swap(callbacks.output());
    return document;
}

void refuseUnknownRequirements(const ptree& document) {
    const auto& known = knownRequirements();
    const auto required = document.get_child_optional("requires");
    if (!required) return;
    for (const auto& entry : *required) {
        const auto name = entry.second.empty() ? entry.second.data() : std::string("[object Object]");
        if (!known.contains(name)) {
            refuse("UNKNOWN_REQUIREMENT", "This project needs \u201c" + name + "\u201d, which this version of Konjugate does not know. Open it in a newer version of Konjugate.",
                valuesOf({{"feature", name}}), exitInvalidInput);
        }
    }
}

// What the engine does after the document's preparation (documentPreparation.cpp): the plugins a project names resolved from the library
// (pluginResolution.cpp), then its FMUs (fmuResolution.cpp), those it keeps unpacked into the cache.
DocumentStep resolutionStep(const std::string& path, const RunFolders& folders, const fmu::FmuContext& fmus) {
    PluginLibrary library{folders.library, std::filesystem::absolute(std::filesystem::path(path)).parent_path(), konjugateVersion()};
    auto names = pluginResolutionNames();
    for (const auto name : fmu::fmuResolutionNames()) names.push_back(name);
    return {names, [library, fmus](Value& document) {
        const bool plugins = resolvePlugins(document, library);
        return fmu::resolveFmus(document, fmus) || plugins;
    }};
}

// A plugin or an FMU that cannot be used, refused by its code: PLUGIN_NOT_INSTALLED, FMU_NOT_INSTALLED and the rest (the app's resolvers'
// codes).
[[noreturn]] void refuseResolution(const CodedError& error, const std::string& code) {
    auto values = Value::object();
    // messageKey names the app's sentence for an FMU refusal (fmuRefusals.mjs); a person reads the message, so the report leaves it out.
    for (const auto& argument : error.arguments().items) {
        if (argument.name != "messageKey") values.set(argument.name, Value::ofString(argument.text));
    }
    refuse(code, error.what(), std::move(values), exitInvalidInput);
}

ReadProject readProject(const std::string& path, bool keepText, const RunFolders& folders, const std::set<std::string>& switches) {
    ReadProject project;
    project.opened = openOrRefuse(path);
    // A model written in chunks is read whole here, as the app read it for its command line.
    try {
        assembleChunkedModel(project.opened);
    } catch (const ContainerError& error) {
        refuse(error.code, "Could not read or decode \"" + path + "\": " + error.what(), valuesOf({{"path", path}}), exitInvalidInput);
    }
    // The document as the engine runs it (documentPreparation.cpp, pluginResolution.cpp, fmuResolution.cpp); the project's own text is kept
    // for what is written from it.
    fmu::FmuContext fmus;
    fmus.library = folders.library;
    fmus.cache = folders.cache;
    fmus.toolchains = folders.toolchains;
    fmus.attachments = &project.opened.attachments;
    fmus.noFmus = switches.contains("no-fmus");
    fmus.buildFmus = switches.contains("build-fmus");
    const auto step = resolutionStep(path, folders, fmus);
    std::optional<std::string> prepared;
    try {
        prepared = preparedModelText(project.opened.json, &step);
    } catch (const CodedError& error) {
        const auto plugin = pluginRefusalCode(error.code());
        const auto fmu = fmu::fmuRefusalCode(error.code());
        // A project the preparation cannot read (a damaged relationship array): the input's, as a plugin or FMU refused is.
        const auto preparation = preparationRefusalCode(error.code());
        if (plugin.empty() && fmu.empty() && preparation.empty()) throw;
        refuseResolution(error, !plugin.empty() ? plugin : !fmu.empty() ? fmu : preparation);
    }
    const auto& runText = prepared ? *prepared : project.opened.json;
    try {
        project.document = parsedTree(runText);
    } catch (const std::exception& error) {
        refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + path + "\": the project's model is not valid JSON.", valuesOf({{"path", path}}), exitInvalidInput);
    }
    // What a run (the reader that keeps the text) needs of the toolchains; validating needs nothing of them.
    if (keepText) project.needs = toolchains::needsOfText(project.document, runText);
    if (keepText) project.text.swap(project.opened.json);
    else std::string{}.swap(project.opened.json);
    if (prepared) std::string{}.swap(*prepared);
    refuseUnknownRequirements(project.document);
    return project;
}

// ---- Reports ------------------------------------------------------------------------------------------------------------------------

Value refusalObject(const Refusal& refusal) {
    auto object = Value::object();
    object.set("ok", Value::ofBoolean(false));
    object.set("code", Value::ofString(refusal.code));
    object.set("message", Value::ofString(refusal.what()));
    object.set("values", refusal.values);
    return object;
}

void writeReport(const std::optional<std::string>& path, const Value& report) {
    if (!path) return;
    try {
        writeFileAtomically(*path, jsonText::stringify(report, 2) + "\n");
    } catch (const std::exception& error) {
        throw Refusal("OUTPUT_UNWRITABLE", "Could not write \"" + *path + "\": " + error.what() + ".", valuesOf({{"path", *path}, {"reason", error.what()}}), exitFailed);
    }
}

// ---- Results ------------------------------------------------------------------------------------------------------------------------

std::uint32_t bigEndian(const std::string& bytes, std::size_t offset) {
    if (offset + 4 > bytes.size()) throw std::runtime_error("The run's result is truncated.");
    return (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[offset])) << 24) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[offset + 1])) << 16) |
        (static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[offset + 2])) << 8) |
        static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[offset + 3]));
}

std::string gzipped(const std::string& input, int level) {
    z_stream stream{};
    if (deflateInit2(&stream, level, Z_DEFLATED, 15 + 16, 8, Z_DEFAULT_STRATEGY) != Z_OK) throw std::runtime_error("gzip could not start");
    std::string output(deflateBound(&stream, static_cast<uLong>(input.size())) + 64, '\0');
    stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(input.data()));
    stream.avail_in = static_cast<uInt>(input.size());
    stream.next_out = reinterpret_cast<Bytef*>(output.data());
    stream.avail_out = static_cast<uInt>(output.size());
    const auto status = deflate(&stream, Z_FINISH);
    const auto written = stream.total_out;
    deflateEnd(&stream);
    if (status != Z_STREAM_END) throw std::runtime_error("gzip could not finish");
    output.resize(written);
    // The operating system byte the app writes on every system (src/projectFile.mjs, gzipOperatingSystem).
    if (output.size() > 9) output[9] = static_cast<char>(19);
    return output;
}

// ---- Dates, as src/ownership.mjs reads and writes them ------------------------------------------------------------------------------

long long daysFromCivil(long long year, unsigned month, unsigned day) {
    year -= month <= 2;
    const long long era = (year >= 0 ? year : year - 399) / 400;
    const auto yearOfEra = static_cast<unsigned>(year - era * 400);
    const unsigned dayOfYear = (153 * (month > 2 ? month - 3 : month + 9) + 2) / 5 + day - 1;
    const unsigned dayOfEra = yearOfEra * 365 + yearOfEra / 4 - yearOfEra / 100 + dayOfYear;
    return era * 146097 + static_cast<long long>(dayOfEra) - 719468;
}

void civilFromDays(long long days, long long& year, unsigned& month, unsigned& day) {
    days += 719468;
    const long long era = (days >= 0 ? days : days - 146096) / 146097;
    const auto dayOfEra = static_cast<unsigned>(days - era * 146097);
    const unsigned yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36524 - dayOfEra / 146096) / 365;
    year = static_cast<long long>(yearOfEra) + era * 400;
    const unsigned dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
    const unsigned monthPart = (5 * dayOfYear + 2) / 153;
    day = dayOfYear - (153 * monthPart + 2) / 5 + 1;
    month = monthPart < 10 ? monthPart + 3 : monthPart - 9;
    year += month <= 2;
}

long long floorDivide(long long value, long long divisor) { return value / divisor - ((value % divisor != 0) && ((value < 0) != (divisor < 0))); }

// new Date(milliseconds).toISOString() without its milliseconds ("2026-11-05T09:14:02Z").
std::string isoSeconds(long long milliseconds) {
    const auto days = floorDivide(milliseconds, 86400000);
    const auto inDay = milliseconds - days * 86400000;
    long long year;
    unsigned month, day;
    civilFromDays(days, year, month, day);
    char yearText[16];
    if (year >= 0 && year <= 9999) std::snprintf(yearText, sizeof yearText, "%04lld", year);
    else std::snprintf(yearText, sizeof yearText, "%c%06lld", year < 0 ? '-' : '+', year < 0 ? -year : year);
    char text[64];
    std::snprintf(text, sizeof text, "%s-%02u-%02uT%02lld:%02lld:%02lldZ", yearText, month, day, inDay / 3600000, inDay / 60000 % 60, inDay / 1000 % 60);
    return text;
}

// Date.parse of the date time string format (ECMA-262, 21.4.1.32; as V8 reads it): the time, or nothing for text in any other form.
std::optional<long long> parsedIsoTime(const std::string& text) {
    std::size_t at = 0;
    const auto digits = [&](std::size_t count, long long& value) {
        if (at + count > text.size()) return false;
        value = 0;
        for (std::size_t index = 0; index < count; ++index) {
            const auto character = text[at + index];
            if (character < '0' || character > '9') return false;
            value = value * 10 + (character - '0');
        }
        at += count;
        return true;
    };
    long long year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0, millisecond = 0;
    if (at < text.size() && (text[at] == '+' || text[at] == '-')) {
        const bool negative = text[at++] == '-';
        if (!digits(6, year) || (negative && year == 0)) return std::nullopt;
        if (negative) year = -year;
    } else if (!digits(4, year)) {
        return std::nullopt;
    }
    if (at < text.size() && text[at] == '-') {
        ++at;
        if (!digits(2, month)) return std::nullopt;
        if (at < text.size() && text[at] == '-') {
            ++at;
            if (!digits(2, day)) return std::nullopt;
        }
    }
    bool hasTime = false, local = false;
    long long offsetMinutes = 0;
    if (at < text.size() && text[at] == 'T') {
        ++at;
        hasTime = true;
        if (!digits(2, hour) || at >= text.size() || text[at++] != ':' || !digits(2, minute)) return std::nullopt;
        if (at < text.size() && text[at] == ':') {
            ++at;
            if (!digits(2, second)) return std::nullopt;
            if (at < text.size() && text[at] == '.') {
                ++at;
                const auto start = at;
                long long fraction = 0;
                int counted = 0;
                while (at < text.size() && text[at] >= '0' && text[at] <= '9') {
                    if (counted < 3) { fraction = fraction * 10 + (text[at] - '0'); ++counted; }
                    ++at;
                }
                if (at == start) return std::nullopt;
                while (counted < 3) { fraction *= 10; ++counted; }
                millisecond = fraction;
            }
        }
        if (at < text.size() && text[at] == 'Z') {
            ++at;
        } else if (at < text.size() && (text[at] == '+' || text[at] == '-')) {
            const int sign = text[at++] == '-' ? -1 : 1;
            long long offsetHours = 0, offsetMinutePart = 0;
            if (!digits(2, offsetHours) || at >= text.size() || text[at++] != ':' || !digits(2, offsetMinutePart)) return std::nullopt;
            if (offsetHours > 23 || offsetMinutePart > 59) return std::nullopt;
            offsetMinutes = sign * (offsetHours * 60 + offsetMinutePart);
        } else {
            local = true;
        }
    }
    if (at != text.size()) return std::nullopt;
    if (month < 1 || month > 12 || day < 1 || day > 31) return std::nullopt;
    if (hour > 23 || minute > 59 || second > 59) {
        if (!(hour == 24 && minute == 0 && second == 0 && millisecond == 0)) return std::nullopt;
    }
    long long milliseconds;
    if (hasTime && local) {
        std::tm parts{};
        parts.tm_year = static_cast<int>(year - 1900);
        parts.tm_mon = static_cast<int>(month - 1);
        parts.tm_mday = static_cast<int>(day);
        parts.tm_hour = static_cast<int>(hour);
        parts.tm_min = static_cast<int>(minute);
        parts.tm_sec = static_cast<int>(second);
        parts.tm_isdst = -1;
        const auto seconds = std::mktime(&parts);
        if (seconds == static_cast<std::time_t>(-1)) return std::nullopt;
        milliseconds = static_cast<long long>(seconds) * 1000 + millisecond;
    } else {
        // A day past the month's last runs into the next month, as Date does.
        milliseconds = (daysFromCivil(year, static_cast<unsigned>(month), 1) + day - 1) * 86400000 + hour * 3600000 + minute * 60000 + second * 1000 + millisecond
            - offsetMinutes * 60000;
    }
    if (std::llabs(milliseconds) > 8640000000000000LL) return std::nullopt;
    return milliseconds;
}

// ---- Ownership, as src/ownership.mjs keeps it -----------------------------------------------------------------------------------------

std::optional<std::string> textField(const Value* value, std::size_t limit = 500) {
    if (!value || !value->isString()) return std::nullopt;
    const auto trimmed = jsonText::trim(value->text);
    if (trimmed.empty()) return std::nullopt;
    return jsonText::utf16Prefix(trimmed, limit);
}

std::optional<std::string> normalizedTimestamp(const Value* value) {
    if (!value || !value->isString()) return std::nullopt;
    const auto time = parsedIsoTime(value->text);
    if (!time) return std::nullopt;
    return isoSeconds(*time);
}

std::optional<Value> normalizedLicense(const Value* raw) {
    if (!raw || !raw->isObject()) return std::nullopt;
    static const std::set<std::string> ids{"all-rights-reserved", "MIT", "Apache-2.0", "MPL-2.0", "CC-BY-4.0", "CC-BY-SA-4.0", "CC0-1.0", "0BSD", "custom"};
    auto license = Value::object();
    std::string id;
    if (const auto* given = raw->member("id"); given && given->isString() && ids.contains(given->text)) id = given->text;
    const auto text = textField(raw->member("text"), 4000);
    const auto url = textField(raw->member("url"));
    if (id.empty() && (text || url)) id = "custom";
    if (id.empty()) return std::nullopt;
    license.set("id", Value::ofString(id));
    if (id == "custom") {
        if (text) license.set("text", Value::ofString(*text));
        if (url) license.set("url", Value::ofString(*url));
    }
    return license;
}

std::optional<Value> normalizedOwnership(const Value* raw, const Value* legacyCopyright = nullptr) {
    static const Value empty = Value::object();
    const Value& block = raw && raw->isObject() ? *raw : empty;
    auto result = Value::object();
    if (const auto owner = textField(block.member("owner"))) result.set("owner", Value::ofString(*owner));
    auto copyright = textField(block.member("copyright"));
    if (!copyright && !jsonText::truthy(raw)) {
        const auto legacy = textField(legacyCopyright);
        if (legacy && *legacy != "Copyright \u00a9 2026 Zenin Easa Panthakkalakath") copyright = legacy;
    }
    if (copyright) result.set("copyright", Value::ofString(*copyright));
    if (auto license = normalizedLicense(block.member("license"))) result.set("license", std::move(*license));
    if (const auto contact = textField(block.member("contact"))) result.set("contact", Value::ofString(*contact));
    if (const auto* confidential = block.member("confidential"); confidential && confidential->kind == Value::Kind::boolean && confidential->boolean) {
        result.set("confidential", Value::ofBoolean(true));
    }
    if (const auto derivedFrom = textField(block.member("derivedFrom"), 4000)) result.set("derivedFrom", Value::ofString(*derivedFrom));
    if (const auto revision = textField(block.member("revision"), 60)) result.set("revision", Value::ofString(*revision));
    if (const auto title = textField(block.member("title"))) result.set("title", Value::ofString(*title));
    if (const auto description = textField(block.member("description"), 4000)) result.set("description", Value::ofString(*description));
    if (const auto notice = textField(block.member("publicNotice"), 300)) result.set("publicNotice", Value::ofString(*notice));
    if (const auto first = normalizedTimestamp(block.member("firstSavedAt"))) result.set("firstSavedAt", Value::ofString(*first));
    if (const auto last = normalizedTimestamp(block.member("lastSavedAt"))) result.set("lastSavedAt", Value::ofString(*last));
    if (const auto savedWith = textField(block.member("savedWith"), 60)) result.set("savedWith", Value::ofString(*savedWith));
    if (result.members.empty()) return std::nullopt;
    return result;
}

std::string replaceAll(std::string text, const std::string& from, const std::string& to) {
    for (auto at = text.find(from); at != std::string::npos; at = text.find(from, at + to.size())) text.replace(at, from.size(), to);
    return text;
}

Value stampedOwnership(const std::optional<Value>& block, long long now, const std::string& version) {
    const long long milliseconds = now * 1000;
    const auto stamp = isoSeconds(milliseconds);
    auto next = block ? normalizedOwnership(&*block).value_or(Value::object()) : Value::object();
    if (const auto* copyright = next.member("copyright"); jsonText::truthy(copyright)) {
        long long year;
        unsigned month, day;
        civilFromDays(floorDivide(milliseconds, 86400000), year, month, day);
        next.set("copyright", Value::ofString(replaceAll(copyright->text, "{year}", std::to_string(year))));
    }
    if (!jsonText::truthy(next.member("firstSavedAt"))) next.set("firstSavedAt", Value::ofString(stamp));
    next.set("lastSavedAt", Value::ofString(stamp));
    const auto versionValue = Value::ofString(version);
    if (const auto savedWith = textField(&versionValue, 60)) next.set("savedWith", Value::ofString(*savedWith));
    return normalizedOwnership(&next).value_or(Value::object());
}

// ---- The commands ---------------------------------------------------------------------------------------------------------------------

// The temporary folders of runs whose engine has ended without taking its own away (killed: SIGKILL, an out-of-memory kill, a cluster's
// time limit), taken away by the next engine, once a process: a folder names its engine's process, and one whose process is gone (or, on
// Windows, and for folders named before, one a day old) is left over. A process id used again by another program only keeps it longer.
void sweepLeftoverRunFolders(const std::filesystem::path& base) {
    static std::atomic<bool> swept{false};
    if (swept.exchange(true)) return;
    std::error_code error;
    const auto now = std::filesystem::file_time_type::clock::now();
    std::vector<std::filesystem::path> gone;
    for (std::filesystem::directory_iterator entry(base, error), end; !error && entry != end; entry.increment(error)) {
        const auto name = entry->path().filename().string();
        if (name.rfind("konjugateRun-", 0) != 0) continue;
        std::error_code status;
        if (!entry->is_directory(status) || entry->is_symlink(status)) continue;
        bool leftover = false;
        bool named = false;
#if !defined(_WIN32)
        // konjugateRun-<process>-<random>
        const auto dash = name.find('-', 13);
        if (dash != std::string::npos && dash > 13) {
            const auto digits = name.substr(13, dash - 13);
            if (std::all_of(digits.begin(), digits.end(), [](char c) { return c >= '0' && c <= '9'; }) && digits.size() < 10) {
                const auto process = static_cast<pid_t>(std::stol(digits));
                named = process > 0;
                leftover = named && ::kill(process, 0) != 0 && errno == ESRCH;
            }
        }
#endif
        // A folder whose engine is still running is never taken, however long its run.
        if (!named) {
            const auto written = std::filesystem::last_write_time(entry->path(), status);
            leftover = !status && now - written > std::chrono::hours(24);
        }
        if (leftover) gone.push_back(entry->path());
    }
    for (const auto& path : gone) std::filesystem::remove_all(path, error);
}

std::filesystem::path temporaryDirectory() {
    std::random_device device;
    std::mt19937_64 generator((static_cast<std::uint64_t>(device()) << 32) ^ static_cast<std::uint64_t>(std::chrono::steady_clock::now().time_since_epoch().count()));
    const auto base = std::filesystem::temp_directory_path();
    sweepLeftoverRunFolders(base);
#if defined(_WIN32)
    const auto process = static_cast<long long>(::_getpid());
#else
    const auto process = static_cast<long long>(::getpid());
#endif
    for (int attempt = 0; attempt < 100; ++attempt) {
        std::ostringstream name;
        name << "konjugateRun-" << process << "-" << std::hex << generator();
        const auto path = base / name.str();
        if (std::filesystem::create_directory(path)) {
            // The run's results (an encrypted project's too) are this user's alone, in a temporary folder others may read.
            std::error_code ignored;
            std::filesystem::permissions(path, std::filesystem::perms::owner_all, std::filesystem::perm_options::replace, ignored);
            return path;
        }
    }
    throw std::runtime_error("A temporary folder for the run could not be made.");
}

std::optional<double> positiveNumber(const Value* value) {
    if (!value || !value->isNumber() || !std::isfinite(value->number) || value->number <= 0) return std::nullopt;
    return value->number;
}

// src/cliArgs.mjs matchRunConfiguration: a configuration named, then numbered, by --configuration (or a run configuration file), else the
// project's active one, its first, or the one the app gives a project that keeps none.
ChosenConfiguration chooseConfiguration(const Value& document, const ptree& tree, const std::optional<std::string>& requested) {
    static const Value noConfigurations = Value::array();
    const auto* given = document.member("runConfigurations");
    const Value& configurations = given && given->isArray() ? *given : noConfigurations;
    std::vector<const ptree*> trees;
    if (const auto child = tree.get_child_optional("runConfigurations")) for (const auto& entry : *child) trees.push_back(&entry.second);
    const auto chosen = [&](std::size_t index) {
        ChosenConfiguration result;
        if (index < trees.size()) result.tree = *trees[index];
        auto item = configurations.items[index];
        // The programs a project's configuration would name to run with (a compiler, an interpreter, an SDK, toolchain settings) are not
        // taken from the project: reading its programs before running them would mean nothing if it chose the executables too. They are
        // this computer's, found as the app finds them (toolchains.cpp); a configuration file given on the command line may still name them.
        result.tree.erase("providers");
        if (item.isObject()) item.erase("providers");
        result.name = jsonText::stringOf(item.member("name"));
        result.targetTime = positiveNumber(item.member("targetTime"));
        result.text = jsonText::stringify(item);
        return result;
    };
    if (requested) {
        for (std::size_t index = 0; index < configurations.items.size(); ++index) {
            const auto* name = configurations.items[index].member("name");
            if (name && name->isString() && name->text == *requested) return chosen(index);
        }
        for (std::size_t index = 0; index < configurations.items.size(); ++index) {
            if (configurations.items[index].isObject() && jsonText::stringOf(configurations.items[index].member("id")) == *requested) return chosen(index);
        }
        std::error_code error;
        if (endsWithJson(*requested) && std::filesystem::is_regular_file(*requested, error)) {
            ChosenConfiguration result;
            try {
                std::ifstream stream(*requested, std::ios::binary);
                std::ostringstream buffer;
                buffer << stream.rdbuf();
                const auto text = buffer.str();
                const auto parsed = jsonText::parse(text);
                if (!parsed.isObject()) throw std::runtime_error("it does not hold a JSON object");
                result.tree = parsedTree(text);
                result.name = jsonText::stringOf(parsed.member("name"));
                result.targetTime = positiveNumber(parsed.member("targetTime"));
                result.text = jsonText::stringify(parsed);
            } catch (const std::exception& failure) {
                refuse("CONFIGURATION_UNREADABLE", "The run configuration \"" + *requested + "\" could not be read: " + failure.what() + ".",
                    valuesOf({{"configuration", *requested}, {"reason", failure.what()}}), exitInvalidInput);
            }
            return result;
        }
        refuse("CONFIGURATION_NOT_FOUND", "No run configuration named or numbered \"" + *requested + "\".", valuesOf({{"configuration", *requested}}), exitUsage);
    }
    const auto* active = document.member("activeRunConfigurationId");
    for (std::size_t index = 0; index < configurations.items.size(); ++index) {
        if (configurations.items[index].isObject() && jsonText::strictlyEqual(configurations.items[index].member("id"), active)) return chosen(index);
    }
    if (!configurations.items.empty() && configurations.items.front().isObject()) return chosen(0);
    ChosenConfiguration fallback;
    fallback.tree.put("id", "0");
    fallback.tree.put("name", "Default");
    fallback.tree.put("globalTimeStep", "0.01");
    fallback.tree.put("outputInterval", "0.1");
    fallback.name = "Default";
    fallback.text = R"({"id":"0","name":"Default","globalTimeStep":0.01,"outputInterval":0.1})";
    return fallback;
}

double targetTimeOf(const std::optional<std::string>& given, const ChosenConfiguration& configuration) {
    if (!given) {
        if (configuration.targetTime) return *configuration.targetTime;
        refuse("TARGET_TIME_REQUIRED", "--target-time <seconds> (a positive number) is required for run: the run configuration \"" + configuration.name + "\" gives none.",
            valuesOf({{"configuration", configuration.name}}), exitUsage);
    }
    const auto trimmed = jsonText::trim(*given);
    char* end = nullptr;
    const double value = trimmed.empty() ? 0 : std::strtod(trimmed.c_str(), &end);
    if (trimmed.empty() || end != trimmed.c_str() + trimmed.size() || !std::isfinite(value) || value <= 0) {
        refuse("TARGET_TIME_INVALID", "--target-time <seconds> (a positive number) is required for run, not \"" + *given + "\".", valuesOf({{"given", *given}}), exitUsage);
    }
    return value;
}

[[noreturn]] void finish(int status) {
    std::cout.flush();
    std::cerr.flush();
    exitImmediately(status);
}

// A CSV field as the app's former writer wrote one (tests/engine/fixtures/resultExportReference.mjs): quoted, its quotes doubled, when it holds a quote, a comma or a line end
// (a carriage return too: a reader, batch-merge's among them, ends a record at one).
std::string csvField(const std::string& text) {
    if (text.find_first_of("\",\r\n") == std::string::npos) return text;
    std::string out = "\"";
    for (const auto character : text) {
        if (character == '"') out += '"';
        out += character;
    }
    return out + "\"";
}

// The configuration as the app's run gives it (src/main.mjs runCliMode, src/engineAdapter.mjs startEngineRun): the chosen one with the
// target time, as fast as it can go, and every node watched for instability unless it says otherwise.
ptree runConfigurationFor(const ChosenConfiguration& chosen, double targetTime, bool recordArrayParts, const RunFolders& folders, const ReadProject& project) {
    auto configuration = chosen.tree;
    configuration.put("targetTime", jsonText::numberText(targetTime));
    configuration.erase("pacing");
    configuration.put("pacing.mode", "fastest");
    configuration.put("pacing.simulationSecondsPerWallSecond", "1");
    if (recordArrayParts) configuration.put("recordArrayParts", "true");
    // The toolchains its programs run with, found and made ready here as the app did before a run (toolchains.cpp): the engine's SDK, the
    // build folder in the cache, the execution mode, and the compiler and Python by the app's rule.
    {
        ptree providers;
        if (const auto given = configuration.get_child_optional("providers")) providers = *given;
        toolchains::completeProviders(providers, folders, project.needs, true);
        configuration.erase("providers");
        configuration.add_child("providers", providers);
    }
    const auto monitoring = configuration.get_child_optional("stabilityMonitoring");
    if (!monitoring || (monitoring->empty() && monitoring->data() == "null")) {
        configuration.erase("stabilityMonitoring");
        ptree nodeIds;
        if (const auto nodes = project.document.get_child_optional("nodes")) {
            for (const auto& node : *nodes) {
                ptree id;
                id.put_value(node.second.get<std::string>("id", "null"));
                nodeIds.push_back({"", id});
            }
        }
        ptree stabilityMonitoring;
        stabilityMonitoring.add_child("nodeIds", nodeIds);
        configuration.add_child("stabilityMonitoring", stabilityMonitoring);
    }

    return configuration;
}

// One run of `document` with `configuration` into `directory`, its result file's bytes (docs/resultFileFormat.md) and their columns. A run
// that fails is refused with ENGINE_FAILURE, its failure code among the values when it has one.
SimulatedRun simulateRun(const ptree& document, const ptree& configuration, const std::shared_ptr<const ExecutionPlan>& plan, const std::filesystem::path& resultPath) {
    try {
        runSimulation(document, configuration, resultPath, nullptr, nullptr, plan);
    } catch (const Refusal&) {
        throw;
    } catch (const std::exception& error) {
        auto values = valuesOf({{"reason", error.what()}});
        if (const auto* coded = dynamic_cast<const MessageCode*>(&error); coded && !coded->code().empty()) values.set("failureCode", Value::ofString(coded->code()));
        refuse("ENGINE_FAILURE", error.what(), std::move(values), exitFailed);
    }
    SimulatedRun run;
    {
        std::ifstream stream(resultPath, std::ios::binary);
        std::ostringstream buffer;
        buffer << stream.rdbuf();
        run.resultBytes = buffer.str();
    }
    try {
        run.columns = readResultColumns(run.resultBytes);
    } catch (const std::exception& error) {
        refuse("ENGINE_FAILURE", std::string("The run's result could not be read: ") + error.what(), valuesOf({{"reason", error.what()}}), exitFailed);
    }
    return run;
}

// A model that does not pass validation, refused saying why: its errors in the report's values (code, message and where), the first three in
// the message.
[[noreturn]] void refuseInvalidModel(const ValidationResult& validation) {
    auto issues = Value::array();
    std::string said;
    std::size_t errors = 0;
    for (const auto& issue : validation.issues) {
        if (issue.severity != "error") continue;
        if (++errors <= 3) said += (said.empty() ? ": " : "; ") + issue.message;
        auto location = Value::object();
        location.set("kind", Value::ofString(issue.location.kind));
        if (!issue.location.entityId.empty()) location.set("entityId", Value::ofString(issue.location.entityId));
        if (!issue.location.field.empty()) location.set("field", Value::ofString(issue.location.field));
        auto entry = Value::object();
        entry.set("code", Value::ofString(issue.code));
        entry.set("message", Value::ofString(issue.message));
        entry.set("location", std::move(location));
        issues.items.push_back(std::move(entry));
    }
    if (errors > 3) said += " (and " + std::to_string(errors - 3) + " more)";
    auto values = Value::object();
    values.set("issues", std::move(issues));
    refuse("MODEL_INVALID", "The model must pass validation before it can run" + said + ".", std::move(values), exitValidationErrors);
}

[[noreturn]] void runCommand(const Arguments& arguments) {
    const auto report = arguments.value("report");
    const auto csvPath = arguments.value("output-csv");
    const auto kjtPath = arguments.value("output-kjt");
    const auto folders = runFoldersFrom(arguments.argc, arguments.argv);
    auto project = readProject(arguments.project, true, folders, arguments.switches);
    Value document;
    try {
        document = jsonText::parse(project.text);
    } catch (const std::exception&) {
        refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + arguments.project + "\": the project's model is not valid JSON.", valuesOf({{"path", arguments.project}}), exitInvalidInput);
    }
    auto chosen = chooseConfiguration(document, project.document, arguments.value("configuration"));
    const double targetTime = targetTimeOf(arguments.value("target-time"), chosen);
    const auto configuration = runConfigurationFor(chosen, targetTime, arguments.switches.contains("record-array-parts"), folders, project);

    std::cout << "Running \"" << arguments.project << "\" with configuration \"" << chosen.name << "\" for " << jsonText::numberText(targetTime)
              << "s of simulated time..." << std::endl;
    const auto validation = validateModel(project.document);
    if (!validation.valid) refuseInvalidModel(validation);

    const auto directory = temporaryDirectory();
    // Taken away when a refusal unwinds past it, and before the process ends (which runs no destructors) when the run succeeds.
    struct Cleanup {
        std::filesystem::path path;
        ~Cleanup() { std::error_code ignored; std::filesystem::remove_all(path, ignored); }
    } cleanup{directory};
    const auto simulated = simulateRun(project.document, configuration, validation.plan, directory / "simulationResult.bin");
    const auto& resultBytes = simulated.resultBytes;
    const auto& columns = simulated.columns;

    // Every output written beside its place first, and put in place only once all are written: a refused run (one output unwritable)
    // leaves none of them, not the project without its CSV.
    std::vector<std::pair<std::string, std::function<std::string()>>> outputs;
    if (kjtPath) {
        outputs.emplace_back(*kjtPath, [&] {
            const auto now = static_cast<long long>(std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count());
            return encodedProjectFile(stampedProjectContent(project.text, &document, now, konjugateVersion()), resultBytes, project.opened.attachments);
        });
    }
    if (csvPath) outputs.emplace_back(*csvPath, [&] { return resultCsv(document, columns); });
    std::vector<std::filesystem::path> temporaries;
    const auto unwritable = [&](const std::string& path, const char* reason) {
        std::error_code ignored;
        for (const auto& temporary : temporaries) std::filesystem::remove(temporary, ignored);
        refuse("OUTPUT_UNWRITABLE", "Could not write \"" + path + "\": " + reason + ".", valuesOf({{"path", path}, {"reason", reason}}), exitFailed);
    };
    for (const auto& [path, bytes] : outputs) {
        try {
            temporaries.push_back(writtenBeside(path, bytes()));
        } catch (const Refusal&) {
            std::error_code ignored;
            for (const auto& temporary : temporaries) std::filesystem::remove(temporary, ignored);
            throw;
        } catch (const std::exception& error) {
            unwritable(path, error.what());
        }
    }
    auto written = Value::array();
    for (std::size_t index = 0; index < outputs.size(); ++index) {
        const auto& path = outputs[index].first;
        try {
            putInPlace(temporaries[index], path);
        } catch (const std::exception& error) {
            temporaries.erase(temporaries.begin(), temporaries.begin() + static_cast<std::ptrdiff_t>(index) + 1);
            unwritable(path, error.what());
        }
        written.items.push_back(Value::ofString(path));
        std::cout << "Wrote " << path << std::endl;
    }
    if (!kjtPath && !csvPath) std::cout << "Simulation completed. Pass --output-kjt and/or --output-csv to save the result." << std::endl;
    auto answer = Value::object();
    answer.set("ok", Value::ofBoolean(true));
    answer.set("configuration", Value::ofString(chosen.name));
    answer.set("targetTime", Value::ofNumber(targetTime));
    answer.set("samples", Value::ofNumber(static_cast<double>(columns.times.size())));
    answer.set("written", std::move(written));
    writeReport(report, answer);
    std::error_code ignored;
    std::filesystem::remove_all(directory, ignored);
    finish(0);
}

[[noreturn]] void validateCommand(const Arguments& arguments) {
    auto project = readProject(arguments.project, false, runFoldersFrom(arguments.argc, arguments.argv), arguments.switches);
    const auto result = validateModel(project.document);
    const auto json = validationReportJson(result);
    if (const auto report = arguments.value("report")) {
        writeReport(report, jsonText::parse(json));
    } else {
        std::cout << json << '\n';
    }
    finish(result.valid ? 0 : exitValidationErrors);
}

}

using namespace portable;

std::string konjugateVersion() { return KONJUGATE_VERSION; }

namespace {
std::string& invokedNameStorage() {
    static std::string name = "konjugate";
    return name;
}
}

void rememberInvokedName(const char* argv0) {
    if (!argv0 || !*argv0) return;
    std::string name = argv0;
    const auto slash = name.find_last_of("/\\");
    if (slash != std::string::npos) name = name.substr(slash + 1);
    if (name.size() > 4) {
        auto extension = name.substr(name.size() - 4);
        std::transform(extension.begin(), extension.end(), extension.begin(), [](unsigned char character) { return static_cast<char>(std::tolower(character)); });
        if (extension == ".exe") name.resize(name.size() - 4);
    }
    if (!name.empty()) invokedNameStorage() = name;
}

const std::string& invokedName() { return invokedNameStorage(); }

bool isPortableCommand(int argc, char** argv) {
    if (argc < 2) return false;
    const std::string command = argv[1];
    if (command == "run") {
        for (int index = 2; index < argc; ++index) if (std::string(argv[index]) == "--output") return false;
        return true;
    }
    if (command == "validate") {
        // The last --report, as parseArguments (and the low-level validate, main.cpp optionPath) take it.
        bool portable = true;
        for (int index = 2; index < argc; ++index) {
            if (std::string(argv[index]) == "--report") portable = index + 1 < argc && endsWithJson(argv[index + 1]);
        }
        return portable;
    }
    return false;
}

void runPortableCommand(int argc, char** argv) {
    std::optional<std::string> report;
    for (int index = 2; index + 1 < argc; ++index) if (std::string(argv[index]) == "--report") report = argv[index + 1];
    try {
        const auto arguments = parseArguments(argc, argv);
        if (arguments.command == "run") runCommand(arguments);
        validateCommand(arguments);
    } catch (const Refusal& refusal) {
        std::cout.flush();
        std::cerr << refusal.code << ": " << refusal.what() << '\n';
        if (refusal.code != "OUTPUT_UNWRITABLE" || !report || refusal.values.member("path") == nullptr || refusal.values.member("path")->text != *report) {
            try {
                writeReport(report, refusalObject(refusal));
            } catch (const Refusal& unwritten) {
                std::cerr << unwritten.code << ": " << unwritten.what() << '\n';
            }
        }
        finish(refusal.exitStatus);
    } catch (const std::exception& error) {
        std::cout.flush();
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        try {
            writeReport(report, refusalObject(Refusal("ENGINE_FAILURE", error.what(), valuesOf({{"reason", error.what()}}), exitFailed)));
        } catch (...) {
        }
        finish(exitFailed);
    }
}

void forEachResultBatch(const std::string& bytes, const std::function<void(const std::vector<double>& stateIds)>& begin,
    const std::function<void(const protocol::SampleBatch& batch)>& visit);

void resultCsvCommand(int argc, char** argv) {
    const std::string usage = invokedName() + " resultCsv <result> --project <project.kjt | model.json> --output <file.csv> [--end-time <seconds>]";
    try {
        std::optional<std::string> resultPath, projectPath, outputPath;
        double endTime = std::numeric_limits<double>::infinity();
        for (int index = 2; index < argc; ++index) {
            const std::string token = argv[index];
            const bool hasValue = index + 1 < argc;
            if (token == "--project" && hasValue) projectPath = argv[++index];
            else if (token == "--output" && hasValue) outputPath = argv[++index];
            else if (token == "--end-time" && hasValue) {
                const std::string given = argv[++index];
                char* end = nullptr;
                endTime = std::strtod(given.c_str(), &end);
                if (given.empty() || end != given.c_str() + given.size() || std::isnan(endTime)) {
                    refuse("INVALID_USAGE", "--end-time <seconds> is a number, not \"" + given + "\". Usage: " + usage, valuesOf({{"given", given}}), exitUsage);
                }
            } else if (token.rfind("--", 0) != 0 && !resultPath) resultPath = token;
            else refuse("INVALID_USAGE", "resultCsv does not take " + token + ". Usage: " + usage, valuesOf({{"option", token}}), exitUsage);
        }
        if (!resultPath || !projectPath || !outputPath) refuse("INVALID_USAGE", "Usage: " + usage, Value::object(), exitUsage);
        // The project's own document, as it is written (not as the engine prepares it): the CSV is headed by its nodes and states.
        std::string json;
        if (hasKjtExtension(*projectPath)) {
            auto opened = openOrRefuse(*projectPath);
            try {
                assembleChunkedModel(opened);
            } catch (const ContainerError& error) {
                refuse(error.code, "Could not read or decode \"" + *projectPath + "\": " + error.what(), valuesOf({{"path", *projectPath}}), exitInvalidInput);
            }
            json.swap(opened.json);
        } else {
            std::ifstream stream(std::filesystem::u8path(*projectPath), std::ios::binary);
            if (!stream) refuse("INPUT_NOT_FOUND", "Could not read \"" + *projectPath + "\".", valuesOf({{"path", *projectPath}}), exitInvalidInput);
            json.assign(std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>());
        }
        std::optional<Value> document;
        try {
            document = jsonText::parse(json);
        } catch (const std::exception&) {
            refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + *projectPath + "\": the project's model is not valid JSON.", valuesOf({{"path", *projectPath}}), exitInvalidInput);
        }
        std::string{}.swap(json);
        const auto result = std::filesystem::u8path(*resultPath);
        if (std::error_code missing; !std::filesystem::is_regular_file(result, missing)) {
            refuse("INPUT_NOT_FOUND", "Could not read \"" + *resultPath + "\".", valuesOf({{"path", *resultPath}}), exitInvalidInput);
        }
        // Written beside the output a part at a time, then put in its place.
        const auto output = std::filesystem::u8path(*outputPath);
        const auto temporary = temporaryBeside(output);
        std::ofstream stream(temporary, std::ios::binary | std::ios::trunc);
        if (!stream) refuse("OUTPUT_UNWRITABLE", "Could not write \"" + *outputPath + "\": the file could not be created.", valuesOf({{"path", *outputPath}}), exitFailed);
        std::string csv;
        std::optional<ResultCsvWriter> writer;
        const auto begin = [&](const std::vector<double>& stateIds) {
            writer.emplace(*document, stateIds, endTime);
            csv = writer->header();
        };
        const auto flush = [&](bool always) {
            if (!always && csv.size() < (1u << 20)) return;
            stream.write(csv.data(), static_cast<std::streamsize>(csv.size()));
            csv.clear();
        };
        try {
            if (isGrowingResult(result)) {
                readGrowingResult(result, [&](const protocol::ResultRunHeader& header) {
                    std::vector<double> stateIds;
                    for (const auto& state : header.state_table().states()) stateIds.push_back(static_cast<double>(state.state_id()));
                    begin(stateIds);
                }, [&](std::uint64_t, double time, const std::vector<double>& states, const std::vector<double>&, const protocol::ResultCheckpoint*, bool) {
                    writer->appendRow(csv, time, states.data());
                    flush(false);
                });
            } else {
                std::ifstream input(result, std::ios::binary);
                const std::string bytes((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
                forEachResultBatch(bytes, begin, [&](const protocol::SampleBatch& batch) {
                    const auto width = static_cast<std::size_t>(batch.state_count());
                    for (int sample = 0; sample < batch.times_size(); ++sample) {
                        writer->appendRow(csv, batch.times(sample), batch.values().data() + static_cast<std::size_t>(sample) * width);
                        flush(false);
                    }
                });
            }
        } catch (const std::exception& error) {
            stream.close();
            std::error_code ignored;
            std::filesystem::remove(temporary, ignored);
            refuse("RESULT_UNREADABLE", "Could not read the result \"" + *resultPath + "\": " + error.what(), valuesOf({{"path", *resultPath}, {"reason", error.what()}}), exitInvalidInput);
        }
        if (!writer) begin({});
        flush(true);
        stream.close();
        std::error_code error;
        if (stream) std::filesystem::rename(temporary, output, error);
        if (!stream || error) {
            std::filesystem::remove(temporary, error);
            refuse("OUTPUT_UNWRITABLE", "Could not write \"" + *outputPath + "\".", valuesOf({{"path", *outputPath}}), exitFailed);
        }
        finish(0);
    } catch (const Refusal& refusal) {
        std::cout.flush();
        std::cerr << refusal.code << ": " << refusal.what() << '\n';
        finish(refusal.exitStatus);
    } catch (const std::exception& error) {
        std::cout.flush();
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        finish(exitFailed);
    }
}

// Each batch of a result file of version 2, in order: its times and its values, sample by sample in the state table's order.
void forEachResultBatch(const std::string& bytes, const std::function<void(const std::vector<double>& stateIds)>& begin,
    const std::function<void(const protocol::SampleBatch& batch)>& visit) {
    if (bytes.size() < 16 || bytes.compare(0, 4, "KJR\x02", 4) != 0 || bytes.compare(bytes.size() - 4, 4, "KJIX") != 0) {
        throw std::runtime_error("It is not a result file of version 2.");
    }
    const auto headerLength = bigEndian(bytes, 4);
    protocol::ResultFile header;
    if (headerLength > bytes.size() - 8 || headerLength > static_cast<std::uint64_t>(std::numeric_limits<int>::max()) || !header.ParseFromArray(bytes.data() + 8, static_cast<int>(headerLength))) {
        throw std::runtime_error("Its header cannot be read.");
    }
    const auto indexLengthOffset = bytes.size() - 8;
    const auto indexLength = bigEndian(bytes, indexLengthOffset);
    protocol::ResultIndex index;
    if (indexLength > indexLengthOffset || indexLength > static_cast<std::uint64_t>(std::numeric_limits<int>::max()) || !index.ParseFromArray(bytes.data() + indexLengthOffset - indexLength, static_cast<int>(indexLength))) {
        throw std::runtime_error("Its index cannot be read.");
    }
    std::vector<double> stateIds;
    for (const auto& state : header.state_table().states()) stateIds.push_back(static_cast<double>(state.state_id()));
    begin(stateIds);
    const auto width = stateIds.size();
    protocol::SampleBatch batch;
    for (const auto& entry : index.batches()) {
        // Bounds by subtraction, so offsets and lengths near 2^64 cannot wrap past them.
        const std::uint64_t offset = entry.offset();
        const std::uint64_t length = entry.length();
        if (offset > bytes.size() || bytes.size() - offset < 4 || length > bytes.size() - offset - 4 || length > static_cast<std::uint64_t>(std::numeric_limits<int>::max())
            || !batch.ParseFromArray(bytes.data() + offset + 4, static_cast<int>(length))) {
            throw std::runtime_error("Its samples cannot be read.");
        }
        if (batch.state_count() != width || static_cast<std::uint64_t>(batch.values_size()) != static_cast<std::uint64_t>(batch.times_size()) * static_cast<std::uint64_t>(width)) {
            throw std::runtime_error("A batch of its samples is inconsistent with its index.");
        }
        visit(batch);
    }
}

ResultColumns readResultColumns(const std::string& bytes) {
    ResultColumns columns;
    forEachResultBatch(bytes, [&](const std::vector<double>& stateIds) { columns.stateIds = stateIds; }, [&](const protocol::SampleBatch& batch) {
        columns.times.insert(columns.times.end(), batch.times().begin(), batch.times().end());
        columns.values.insert(columns.values.end(), batch.values().begin(), batch.values().end());
    });
    return columns;
}

ResultCsvWriter::ResultCsvWriter(const Value& document, const std::vector<double>& stateIds, double endTime) : endTime_(endTime) {
    struct Signal {
        double stateId;
        bool hasId;
        std::string header;
        std::string path;
    };
    std::vector<Signal> signals;
    const auto* subsystems = document.member("subsystems");
    // src/components.mjs subsystemPath: the names of the subsystems a node is in, outermost first.
    const auto pathOf = [&](const Value* subsystemId) {
        std::vector<std::string> names;
        std::vector<const Value*> seen;
        for (const Value* id = subsystemId && subsystemId->kind != Value::Kind::null ? subsystemId : nullptr; id;) {
            if (std::any_of(seen.begin(), seen.end(), [&](const Value* other) { return jsonText::strictlyEqual(other, id); })) break;
            seen.push_back(id);
            const Value* found = nullptr;
            if (subsystems && subsystems->isArray()) {
                for (const auto& subsystem : subsystems->items) if (jsonText::strictlyEqual(subsystem.member("id"), id)) { found = &subsystem; break; }
            }
            if (!found) break;
            names.insert(names.begin(), jsonText::stringOf(found->member("name")));
            const auto* parent = found->member("parentSubsystemId");
            id = parent && parent->kind != Value::Kind::null ? parent : nullptr;
        }
        std::string path;
        for (std::size_t index = 0; index < names.size(); ++index) path += (index ? " / " : "") + names[index];
        return path;
    };
    if (const auto* nodes = document.member("nodes"); nodes && nodes->isArray()) {
        for (const auto& node : nodes->items) {
            if (jsonText::truthy(node.member("deleted"))) continue;
            const auto* states = node.member("states");
            if (!states || !states->isArray()) continue;
            for (const auto& state : states->items) {
                const auto* id = state.member("id");
                const auto* unit = state.member("unit");
                signals.push_back({id && id->isNumber() ? id->number : 0, id && id->isNumber(),
                    jsonText::stringOf(node.member("name")) + " \u2014 " + jsonText::stringOf(state.member("name")) + (jsonText::truthy(unit) ? " (" + jsonText::stringOf(unit) + ")" : ""),
                    pathOf(node.member("subsystemId"))});
            }
        }
    }
    // withInstancePaths (tests/engine/fixtures/resultExportReference.mjs): a header two columns would share is given its subsystem's path.
    std::map<std::string, std::size_t> counts;
    for (const auto& signal : signals) ++counts[signal.header];
    for (auto& signal : signals) if (counts[signal.header] > 1 && !signal.path.empty()) signal.header = signal.path + " / " + signal.header;

    header_ = csvField("time (s)");
    for (const auto& signal : signals) {
        header_ += "," + csvField(signal.header);
        std::optional<std::size_t> position;
        if (signal.hasId) {
            for (std::size_t index = 0; index < stateIds.size(); ++index) if (stateIds[index] == signal.stateId) { position = index; break; }
        }
        anyFound_ = anyFound_ || position.has_value();
        positions_.push_back(position);
    }
}

void ResultCsvWriter::appendRow(std::string& csv, double time, const double* values) const {
    // resultSignalSeries's window: from 0 to the end of what the result holds (the app's availableResultTime, else Infinity).
    if (!anyFound_ || time < 0 || time > endTime_) return;
    csv += '\n';
    csv += csvField(jsonText::numberText(time));
    for (const auto& position : positions_) {
        csv += ',';
        if (position) csv += csvField(jsonText::numberText(values[*position]));
    }
}

std::string resultCsv(const Value& document, const ResultColumns& result) {
    const ResultCsvWriter writer(document, result.stateIds);
    std::string csv = writer.header();
    const auto width = result.stateIds.size();
    for (std::size_t sample = 0; sample < result.times.size(); ++sample) writer.appendRow(csv, result.times[sample], result.values.data() + sample * width);
    return csv;
}

std::string stampedProjectContent(const std::string& content, const Value* document, long long now, const std::string& version) {
    std::optional<Value> parsed;
    if (!document) {
        try {
            parsed = jsonText::parse(content);
        } catch (const std::exception&) {
            return content;
        }
        document = &*parsed;
    }
    const auto* format = document->member("format");
    if (!document->isObject() || !format || !format->isString() || format->text != "konjugate") return content;
    auto stamped = *document;
    stamped.set("ownership", stampedOwnership(normalizedOwnership(document->member("ownership"), document->member("copyright")), now, version));
    return jsonText::stringify(stamped, 4) + "\n";
}

std::string encodedProjectFile(const std::string& content, const std::string& result, const std::vector<ProjectAttachment>& attachments) {
    // src/projectFile.mjs encodeModelSection: the text itself (gzip level 9), or, past the longest text JavaScript holds, the same model
    // written compact (level 6); a model longer than that is written in chunks, which this does not write yet.
    constexpr std::size_t maximumTextLength = (std::size_t{1} << 29) - 24;
    std::string model;
    if (jsonText::utf16Length(content) <= maximumTextLength) {
        model = gzipped(content, 9);
    } else {
        const auto compact = jsonText::stringify(jsonText::parse(content), 0);
        if (jsonText::utf16Length(compact) > maximumTextLength) throw std::runtime_error("the project is too large to write as one text, and chunked projects are not written yet");
        model = gzipped(compact, 6);
    }
    auto metadata = Value::object();
    metadata.set("compression", Value::ofString("gzip"));
    metadata.set("modelPayloadLength", Value::ofNumber(static_cast<double>(model.size())));
    metadata.set("resultPayloadLength", Value::ofNumber(static_cast<double>(result.size())));
    if (!attachments.empty()) {
        auto listed = Value::array();
        for (const auto& attachment : attachments) {
            auto entry = Value::object();
            entry.set("kind", Value::ofString(attachment.kind));
            entry.set("name", Value::ofString(attachment.name));
            entry.set("length", Value::ofNumber(static_cast<double>(attachment.bytes.size())));
            entry.set("sha256", Value::ofString(attachment.sha256));
            listed.items.push_back(std::move(entry));
        }
        metadata.set("attachments", std::move(listed));
    }
    const auto header = jsonText::stringify(metadata, 0);
    std::string file("KJTF", 4);
    file += static_cast<char>(attachments.empty() ? 1 : 2);
    file += static_cast<char>(1);
    const auto length = static_cast<std::uint32_t>(header.size());
    file += static_cast<char>((length >> 24) & 0xff);
    file += static_cast<char>((length >> 16) & 0xff);
    file += static_cast<char>((length >> 8) & 0xff);
    file += static_cast<char>(length & 0xff);
    file += header;
    file += model;
    file += result;
    for (const auto& attachment : attachments) file += attachment.bytes;
    return file;
}

}
