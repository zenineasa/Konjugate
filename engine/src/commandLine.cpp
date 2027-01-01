/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "commandLine.hpp"
#include "engineProtocol.pb.h"
#include "konjugate/processExit.hpp"
#include "messageArguments.hpp"
#include "modelValidator.hpp"
#include "projectContainer.hpp"
#include "simulationRunner.hpp"
#include "validationReport.hpp"
#include "wholeModelIntegration.hpp"
#include <boost/property_tree/json_parser.hpp>
#include <zlib.h>
#include <algorithm>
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

#ifndef KONJUGATE_VERSION
#define KONJUGATE_VERSION ""
#endif

namespace konjugate {
namespace {

using jsonText::Value;
using boost::property_tree::ptree;

// ---- Refusals ------------------------------------------------------------------------------------------------------------------------

// A command refused: its stable code, its English message and the values the message holds. Exit statuses are docs/engineCli.md's.
struct Refusal : std::runtime_error {
    Refusal(std::string codeGiven, const std::string& message, Value valuesGiven, int exitStatusGiven)
        : std::runtime_error(message), code(std::move(codeGiven)), values(std::move(valuesGiven)), exitStatus(exitStatusGiven) {}
    std::string code;
    Value values;
    int exitStatus;
};

constexpr int exitValidationErrors = 2;
constexpr int exitInvalidInput = 3;
constexpr int exitCredentials = 4;
constexpr int exitFailed = 5;
constexpr int exitUsage = 64;
constexpr int exitAppPrepares = 75;

Value valuesOf(std::initializer_list<std::pair<const char*, std::string>> entries) {
    auto values = Value::object();
    for (const auto& [key, text] : entries) values.set(key, Value::ofString(text));
    return values;
}

[[noreturn]] void refuse(const std::string& code, const std::string& message, Value values, int exitStatus) {
    throw Refusal(code, message, std::move(values), exitStatus);
}

void writeFileAtomically(const std::filesystem::path& path, const std::string& bytes) {
    const auto temporary = std::filesystem::path(path.string() + ".tmp");
    {
        std::ofstream stream(temporary, std::ios::binary | std::ios::trunc);
        if (!stream) throw std::runtime_error("the file could not be created");
        stream.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        stream.close();
        if (!stream) throw std::runtime_error("the file could not be written");
    }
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
    std::string command;
    std::string project;
    std::map<std::string, std::string> values;
    std::set<std::string> switches;
    std::optional<std::string> value(const std::string& name) const {
        const auto found = values.find(name);
        return found == values.end() ? std::nullopt : std::optional<std::string>(found->second);
    }
};

const std::string runUsage = "konjugate run <project.kjt> [--configuration <name|id|file.json>] [--target-time <seconds>] [--record-array-parts] "
                             "[--output-csv <file>] [--output-kjt <file>] [--report <file.json>]";
const std::string validateUsage = "konjugate validate <project.kjt> [--report <file.json>]";

// As the app's --cli splits them (src/cliArgs.mjs): `--name value`, a switch that takes no value (--record-array-parts) anywhere, and the
// project. What the command does not take is refused, so a mistyped option is never quietly left out.
Arguments parseArguments(int argc, char** argv) {
    Arguments arguments;
    arguments.command = argv[1];
    const bool run = arguments.command == "run";
    const std::set<std::string> valued = run ? std::set<std::string>{"configuration", "target-time", "output-csv", "output-kjt", "report"}
                                             : std::set<std::string>{"report"};
    const std::set<std::string> switches = run ? std::set<std::string>{"record-array-parts"} : std::set<std::string>{};
    const auto& usage = run ? runUsage : validateUsage;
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
    using Callbacks = boost::property_tree::json_parser::detail::standard_callbacks<ptree>;
    Callbacks callbacks;
    boost::property_tree::json_parser::detail::encoding<char> encoding;
    boost::property_tree::json_parser::detail::read_json_internal(json.cbegin(), json.cend(), encoding, callbacks, std::string{});
    ptree document;
    document.swap(callbacks.output());
    return document;
}

bool present(const ptree& tree, const std::string& key) { return static_cast<bool>(tree.get_child_optional(key)); }
bool holdsSomething(const ptree& tree, const std::string& key) {
    const auto child = tree.get_child_optional(key);
    return child && (!child->empty() || (!child->data().empty() && child->data() != "null"));
}
std::vector<std::string> listed(const ptree& tree, const std::string& key) {
    std::vector<std::string> names;
    if (const auto child = tree.get_child_optional(key)) for (const auto& entry : *child) names.push_back(entry.second.data());
    return names;
}

// What the app still prepares before the engine is given a project (docs/proposals/engineCommandLine.md, "Today"; until stage 2 moves it
// into the engine, and stages 3 and 5 the plugins, programs and FMUs): the name of the first thing this project needs of that, or "" for a
// project the app would hand the engine as it is (src/main.mjs runCliMode: withArrayLiveLinked, applyRootPortSignals, executionProjectDocument,
// engineDocument; src/engineAdapter.mjs resolveForEngine, preparePython, withCompilerReady). tests/engine/portableCommandLine.mjs holds
// this to the app: every bundled example it takes is one the app's preparation leaves unchanged.
std::string preparationNeeded(const ptree& document) {
    for (const auto& name : listed(document, "requires")) {
        if (name == "rootPortSignals" || name == "fmuStartValues" || name == "fmuAttachments" || name == "bindingTransforms") return name;
    }
    std::string implementation;
    bool subsystemTrace = false, arrayMember = false;
    const std::function<void(const ptree&)> walk = [&](const ptree& tree) {
        for (const auto& [key, child] : tree) {
            if (key == "implementation" && implementation.empty()) {
                const auto kind = child.get<std::string>("kind", "");
                implementation = kind == "fmi" ? "fmus" : present(child, "pluginId") || kind == "plugin" ? "plugins" : "programs";
            } else if (key == "definitionKey" || key == "subsystemId") {
                subsystemTrace = true;
            } else if (key == "arrayId") {
                arrayMember = true;
            }
            if (!child.empty()) walk(child);
        }
    };
    walk(document);
    if (!implementation.empty()) return implementation;
    bool exposed = false;
    if (const auto shared = document.get_child_optional("sharedParameters")) for (const auto& entry : *shared) exposed = exposed || present(entry.second, "exposed");
    if (holdsSomething(document, "subsystems") || holdsSomething(document, "subsystemDefinitions") || present(document, "component") || subsystemTrace || exposed) {
        return "subsystems";
    }
    if (holdsSomething(document, "edgeGroups")) return "relationshipGroups";
    const auto required = listed(document, "requires");
    const auto requiresFeature = [&](const std::string& name) { return std::find(required.begin(), required.end(), name) != required.end(); };
    bool arraysSentinel = false, algebraicSentinel = false, conditions = false;
    if (const auto edges = document.get_child_optional("edges")) {
        for (const auto& entry : *edges) {
            const auto sentinel = entry.second.get_optional<std::string>("sentinel");
            if (sentinel && *sentinel == "relationshipArrays") arraysSentinel = true;
            if (sentinel && *sentinel == "algebraicStates") algebraicSentinel = true;
            if (!sentinel && holdsSomething(entry.second, "conditions")) conditions = true;
        }
    }
    if (present(document, "relationshipArrays") || arrayMember || arraysSentinel || requiresFeature("relationshipArrays")) return "relationshipArrays";
    // Algebraic states (src/algebraicStates.mjs, markAlgebraicStates) as a saved project has them: marked, with their sentinel and every
    // state's kind said; or none of it. Anything between is what the app's preparation would change.
    bool instant = false, kindSaid = false, startsNear = false;
    if (const auto nodes = document.get_child_optional("nodes")) {
        for (const auto& node : *nodes) {
            if (holdsSomething(node.second, "conditions")) conditions = true;
            if (const auto states = node.second.get_child_optional("states")) {
                for (const auto& state : *states) {
                    const auto kind = state.second.get_optional<std::string>("kind");
                    if (kind && (*kind == "algebraic" || *kind == "found")) instant = true;
                    else if (kind) kindSaid = true;
                    if (present(state.second, "initialValueFixed")) startsNear = true;
                }
            }
        }
    }
    const bool needed = instant || conditions;
    const bool marked = requiresFeature("algebraicStates");
    if (needed ? !(marked && algebraicSentinel && (!instant || kindSaid)) : (marked || algebraicSentinel || startsNear)) return "algebraicStates";
    return "";
}

std::string preparationText(const std::string& feature) {
    if (feature == "chunkedModel") return "is written in chunks";
    if (feature == "subsystems") return "uses subsystems or components";
    if (feature == "relationshipGroups") return "uses relationship groups";
    if (feature == "relationshipArrays") return "uses relationship arrays";
    if (feature == "algebraicStates") return "has algebraic states or conditions not marked as a saved project marks them";
    if (feature == "programs") return "runs programs";
    if (feature == "plugins") return "uses plugins";
    if (feature == "fmus") return "uses FMUs";
    return "needs \"" + feature + "\"";
}

void refuseUnprepared(const std::string& path, const std::string& feature) {
    if (feature.empty()) return;
    refuse("NEEDS_PREPARATION", "\"" + path + "\" " + preparationText(feature) + ", which this engine's command line does not prepare yet; run it with the app's konjugate --cli.",
        valuesOf({{"path", path}, {"feature", feature}}), exitInvalidInput);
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

// A project as the portable commands read it: its document as a tree for the engine, and its text.
struct ReadProject {
    OpenedProject opened;
    ptree document;
    std::string text;
};

ReadProject readProject(const std::string& path, bool keepText) {
    ReadProject project;
    project.opened = openOrRefuse(path);
    if (project.opened.chunked) refuseUnprepared(path, "chunkedModel");
    try {
        project.document = parsedTree(project.opened.json);
    } catch (const std::exception& error) {
        refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + path + "\": the project's model is not valid JSON.", valuesOf({{"path", path}}), exitInvalidInput);
    }
    if (keepText) project.text.swap(project.opened.json);
    else std::string{}.swap(project.opened.json);
    refuseUnprepared(path, preparationNeeded(project.document));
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

std::filesystem::path temporaryDirectory() {
    std::random_device device;
    std::mt19937_64 generator((static_cast<std::uint64_t>(device()) << 32) ^ static_cast<std::uint64_t>(std::chrono::steady_clock::now().time_since_epoch().count()));
    const auto base = std::filesystem::temp_directory_path();
    for (int attempt = 0; attempt < 100; ++attempt) {
        std::ostringstream name;
        name << "konjugateRun-" << std::hex << generator();
        const auto path = base / name.str();
        if (std::filesystem::create_directory(path)) return path;
    }
    throw std::runtime_error("A temporary folder for the run could not be made.");
}

struct ChosenConfiguration {
    ptree tree;
    std::string name;
    std::optional<double> targetTime;
};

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
        const auto& item = configurations.items[index];
        result.name = jsonText::stringOf(item.member("name"));
        result.targetTime = positiveNumber(item.member("targetTime"));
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

[[noreturn]] void runCommand(const Arguments& arguments) {
    const auto report = arguments.value("report");
    const auto csvPath = arguments.value("output-csv");
    const auto kjtPath = arguments.value("output-kjt");
    auto project = readProject(arguments.project, true);
    Value document;
    try {
        document = jsonText::parse(project.text);
    } catch (const std::exception&) {
        refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + arguments.project + "\": the project's model is not valid JSON.", valuesOf({{"path", arguments.project}}), exitInvalidInput);
    }
    auto chosen = chooseConfiguration(document, project.document, arguments.value("configuration"));
    const double targetTime = targetTimeOf(arguments.value("target-time"), chosen);

    // The configuration as the app's run gives it (src/main.mjs runCliMode, src/engineAdapter.mjs startEngineRun): the chosen one with the
    // target time, as fast as it can go, and every node watched for instability unless it says otherwise.
    auto& configuration = chosen.tree;
    configuration.put("targetTime", jsonText::numberText(targetTime));
    configuration.erase("pacing");
    configuration.put("pacing.mode", "fastest");
    configuration.put("pacing.simulationSecondsPerWallSecond", "1");
    if (arguments.switches.contains("record-array-parts")) configuration.put("recordArrayParts", "true");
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

    std::cout << "Running \"" << arguments.project << "\" with configuration \"" << chosen.name << "\" for " << jsonText::numberText(targetTime)
              << "s of simulated time..." << std::endl;
    const auto validation = validateModel(project.document);
    if (!validation.valid) refuse("MODEL_INVALID", "The model must pass validation before it can run.", Value::object(), exitValidationErrors);

    const auto directory = temporaryDirectory();
    // Taken away when a refusal unwinds past it, and before the process ends (which runs no destructors) when the run succeeds.
    struct Cleanup {
        std::filesystem::path path;
        ~Cleanup() { std::error_code ignored; std::filesystem::remove_all(path, ignored); }
    } cleanup{directory};
    const auto resultPath = directory / "simulationResult.bin";
    try {
        runSimulation(project.document, configuration, resultPath, nullptr, nullptr, validation.plan);
    } catch (const Refusal&) {
        throw;
    } catch (const std::exception& error) {
        auto values = valuesOf({{"reason", error.what()}});
        if (const auto* coded = dynamic_cast<const MessageCode*>(&error); coded && !coded->code().empty()) values.set("failureCode", Value::ofString(coded->code()));
        refuse("ENGINE_FAILURE", error.what(), std::move(values), exitFailed);
    }
    std::string resultBytes;
    {
        std::ifstream stream(resultPath, std::ios::binary);
        std::ostringstream buffer;
        buffer << stream.rdbuf();
        resultBytes = buffer.str();
    }
    ResultColumns columns;
    try {
        columns = readResultColumns(resultBytes);
    } catch (const std::exception& error) {
        refuse("ENGINE_FAILURE", std::string("The run's result could not be read: ") + error.what(), valuesOf({{"reason", error.what()}}), exitFailed);
    }

    auto written = Value::array();
    const auto output = [&](const std::string& path, const std::function<std::string()>& bytes) {
        try {
            writeFileAtomically(path, bytes());
        } catch (const Refusal&) {
            throw;
        } catch (const std::exception& error) {
            refuse("OUTPUT_UNWRITABLE", "Could not write \"" + path + "\": " + error.what() + ".", valuesOf({{"path", path}, {"reason", error.what()}}), exitFailed);
        }
        written.items.push_back(Value::ofString(path));
        std::cout << "Wrote " << path << std::endl;
    };
    if (kjtPath) {
        output(*kjtPath, [&] {
            const auto now = static_cast<long long>(std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count());
            return encodedProjectFile(stampedProjectContent(project.text, &document, now, konjugateVersion()), resultBytes);
        });
    }
    if (csvPath) output(*csvPath, [&] { return resultCsv(document, columns); });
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
    auto project = readProject(arguments.project, false);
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

std::string konjugateVersion() { return KONJUGATE_VERSION; }

bool isPortableCommand(int argc, char** argv) {
    if (argc < 2) return false;
    const std::string command = argv[1];
    if (command == "run") {
        for (int index = 2; index < argc; ++index) if (std::string(argv[index]) == "--output") return false;
        return true;
    }
    if (command == "validate") {
        for (int index = 2; index < argc; ++index) {
            if (std::string(argv[index]) == "--report") return index + 1 < argc && endsWithJson(argv[index + 1]);
        }
        return true;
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
        // Started by the app's --cli (src/cliLauncher.mjs), a project the app still prepares itself is handed back to it without a word:
        // exit status 75, which the launcher takes to run the project on its own path, which says what it says about it.
        const auto launcher = std::getenv("KONJUGATE_CLI_LAUNCHER");
        if (launcher && std::string(launcher) == "1" &&
            (refusal.code == "NEEDS_PREPARATION" || refusal.code == "UNSUPPORTED_VERSION" || refusal.code == "UNSUPPORTED_FILE_FORMAT")) {
            finish(exitAppPrepares);
        }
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

ResultColumns readResultColumns(const std::string& bytes) {
    if (bytes.size() < 16 || bytes.compare(0, 4, "KJR\x02", 4) != 0 || bytes.compare(bytes.size() - 4, 4, "KJIX") != 0) {
        throw std::runtime_error("It is not a result file of version 2.");
    }
    const auto headerLength = bigEndian(bytes, 4);
    protocol::ResultFile header;
    if (8 + static_cast<std::size_t>(headerLength) > bytes.size() || !header.ParseFromArray(bytes.data() + 8, static_cast<int>(headerLength))) {
        throw std::runtime_error("Its header cannot be read.");
    }
    const auto indexLengthOffset = bytes.size() - 8;
    const auto indexLength = bigEndian(bytes, indexLengthOffset);
    protocol::ResultIndex index;
    if (indexLength > indexLengthOffset || !index.ParseFromArray(bytes.data() + indexLengthOffset - indexLength, static_cast<int>(indexLength))) {
        throw std::runtime_error("Its index cannot be read.");
    }
    ResultColumns columns;
    for (const auto& state : header.state_table().states()) columns.stateIds.push_back(static_cast<double>(state.state_id()));
    const auto width = columns.stateIds.size();
    for (const auto& entry : index.batches()) {
        protocol::SampleBatch batch;
        const auto offset = entry.offset() + 4;
        if (offset + entry.length() > bytes.size() || !batch.ParseFromArray(bytes.data() + offset, static_cast<int>(entry.length()))) {
            throw std::runtime_error("Its samples cannot be read.");
        }
        if (batch.state_count() != width || static_cast<std::size_t>(batch.values_size()) != static_cast<std::size_t>(batch.times_size()) * width) {
            throw std::runtime_error("A batch of its samples is inconsistent with its index.");
        }
        columns.times.insert(columns.times.end(), batch.times().begin(), batch.times().end());
        columns.values.insert(columns.values.end(), batch.values().begin(), batch.values().end());
    }
    return columns;
}

std::string resultCsv(const Value& document, const ResultColumns& result) {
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
    // src/resultExport.mjs withInstancePaths: a header two columns would share is given its subsystem's path.
    std::map<std::string, std::size_t> counts;
    for (const auto& signal : signals) ++counts[signal.header];
    for (auto& signal : signals) if (counts[signal.header] > 1 && !signal.path.empty()) signal.header = signal.path + " / " + signal.header;

    const auto field = [](const std::string& text) {
        if (text.find_first_of("\",\n") == std::string::npos) return text;
        std::string out = "\"";
        for (const auto character : text) {
            if (character == '"') out += '"';
            out += character;
        }
        return out + "\"";
    };
    const auto width = result.stateIds.size();
    std::vector<std::optional<std::size_t>> positions;
    bool anyFound = false;
    for (const auto& signal : signals) {
        std::optional<std::size_t> position;
        if (signal.hasId) {
            for (std::size_t index = 0; index < width; ++index) if (result.stateIds[index] == signal.stateId) { position = index; break; }
        }
        anyFound = anyFound || position.has_value();
        positions.push_back(position);
    }
    std::string csv = field("time (s)");
    for (const auto& signal : signals) csv += "," + field(signal.header);
    if (anyFound) {
        for (std::size_t sample = 0; sample < result.times.size(); ++sample) {
            const double time = result.times[sample];
            // resultSignalSeries's window, from 0 to Infinity.
            if (time < 0 || time > std::numeric_limits<double>::infinity()) continue;
            csv += '\n';
            csv += field(jsonText::numberText(time));
            for (const auto& position : positions) {
                csv += ',';
                if (position) csv += field(jsonText::numberText(result.values[sample * width + *position]));
            }
        }
    }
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

std::string encodedProjectFile(const std::string& content, const std::string& result) {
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
    const auto header = jsonText::stringify(metadata, 0);
    std::string file("KJTF", 4);
    file += static_cast<char>(1);
    file += static_cast<char>(1);
    const auto length = static_cast<std::uint32_t>(header.size());
    file += static_cast<char>((length >> 24) & 0xff);
    file += static_cast<char>((length >> 16) & 0xff);
    file += static_cast<char>((length >> 8) & 0xff);
    file += static_cast<char>(length & 0xff);
    file += header;
    file += model;
    file += result;
    return file;
}

}
