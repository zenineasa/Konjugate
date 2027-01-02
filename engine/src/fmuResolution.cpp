/* Copyright © 2027 Zenin Easa Panthakkalakath */

// FMUs resolved by the engine (fmuResolution.hpp; docs/proposals/engineCommandLine.md, stage 5). A port of the app's src/fmiResolver.mjs and
// the parts of src/fmiModelDescription.mjs, src/fmiBinary.mjs, src/fmuBuildInformation.mjs, src/fmuRecipes.mjs, src/fmuBuilds.mjs and
// src/fmuSourceBuild.mjs it read with, key for key and byte for byte where the app's output was bytes (the generated program, whose text is
// the build cache's key: its header still names src/fmiResolver.mjs, as every program built before names it, so those are used again).
// tests/engine/fmuResolutionParity.mjs holds it to the app's resolver, kept as the reference in tests/engine/fixtures.

#include "fmuResolution.hpp"
#include "commandLine.hpp"
#include "messageArguments.hpp"

#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <map>
#include <optional>
#include <set>
#include <stdexcept>
#include <unordered_map>

#ifndef __EMSCRIPTEN__
#include "cppToolchain.hpp"
#include "konjugate/processExit.hpp"
#include "runFolders.hpp"
#include "toolchains.hpp"
#include "xmlDocument.hpp"
#include "zipReader.hpp"
#include <openssl/evp.h>
#include <array>
#include <atomic>
#include <chrono>
#include <fstream>
#include <functional>
#include <iterator>
#include <random>
#include <regex>
#include <sstream>
#include <system_error>
#include <thread>
#include <cctype>
#if !defined(_WIN32)
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#else
#include <process.h>
#endif
#else
#include "konjugate/processExit.hpp"
#endif

namespace konjugate::fmu {

using jsonText::Value;

namespace {

// ---- Refusals -------------------------------------------------------------------------------------------------------------------------

[[noreturn]] void refuse(const std::string& code, const std::string& message, MessageArguments arguments = {}) {
    throw CodedError(code, message, std::move(arguments));
}

std::string nodeLabel(const Value& node) {
    const auto* name = node.member("name");
    if (name && name->kind != Value::Kind::null) return jsonText::stringOf(name);
    return jsonText::stringOf(node.member("id"));
}

bool fittedInUse(const Value* implementation) {
    const auto* fitted = implementation && implementation->isObject() ? implementation->member("fitted") : nullptr;
    const auto* use = fitted && fitted->isObject() ? fitted->member("use") : nullptr;
    return use && use->isString() && use->text == "fitted";
}

bool isFmiImplementation(const Value* implementation) {
    const auto* kind = implementation && implementation->isObject() ? implementation->member("kind") : nullptr;
    return kind && kind->isString() && kind->text == "fmi";
}

// What the app's resolver took off `requires` (src/nodeProgram.mjs): start values, kept FMUs and binding transforms are the host's work.
bool dropHostRequirements(Value& document) {
    auto* required = document.member("requires");
    if (!required || !required->isArray()) return false;
    static const std::set<std::string> handled{"fmuStartValues", "fmuAttachments", "bindingTransforms"};
    const auto isHandled = [](const Value& entry) { return entry.isString() && handled.contains(entry.text); };
    if (std::none_of(required->items.begin(), required->items.end(), isHandled)) return false;
    required->items.erase(std::remove_if(required->items.begin(), required->items.end(), isHandled), required->items.end());
    if (required->items.empty()) document.erase("requires");
    return true;
}

}

const std::vector<std::string_view>& fmuResolutionNames() {
    static const std::vector<std::string_view> names{"fmi\"", "fmuStartValues\"", "fmuAttachments\"", "bindingTransforms\""};
    return names;
}

std::string fmuRefusalCode(const std::string& code) {
    // Only the refusals of resolution: an FMU's own refusal during a run (runFailureCodes.hpp, fmuRefused) is a failure of the run.
    static const std::set<std::string> resolutionCodes = {
        "fmuNotInstalled", "fmuNeedsBuild", "fmuPlatformMissing", "fmuNeedsTool", "fmuOncePerProcess", "fmuNoModelExchange", "fmuKeyCollision",
        "fmuBindingUnknown", "fmuBindingDuplicate", "fmuValueInvalid", "fmuBindingMissing", "fmuTransformInvalid", "fmuOutputMissing",
        "fmuOutputUnknown", "fmuStateMissing", "fmuReferenceInvalid", "fmuAttachmentMismatch", "fmuDescriptionInvalid", "fmuArchiveInvalid",
        "fmuBuildFailed", "fmuNotAllowed", "fmuUnavailable"};
    if (!resolutionCodes.contains(code)) return {};
    std::string upper;
    for (const char character : code) {
        if (std::isupper(static_cast<unsigned char>(character)) && !upper.empty()) upper += '_';
        upper += static_cast<char>(std::toupper(static_cast<unsigned char>(character)));
    }
    return upper;
}

#ifdef __EMSCRIPTEN__

// FMI is compiled out of the web edition's engine: a node that needs its FMU is refused by name. A node whose fitted version is in use runs
// as its equations, with no FMU, and is left as it is, as is a switched-off one.
bool resolveFmus(Value& document, const FmuContext&) {
    bool changed = false;
    if (auto* nodes = document.member("nodes"); nodes && nodes->isArray()) {
        for (auto& node : nodes->items) {
            if (!node.isObject()) continue;
            const auto* enabled = node.member("enabled");
            if (enabled && enabled->kind == Value::Kind::boolean && !enabled->boolean) {
                // Switched off, it is not run: it reaches the engine without its FMU, as on the desktop.
                if (isFmiImplementation(node.member("implementation"))) { node.erase("implementation"); changed = true; }
                continue;
            }
            const auto* implementation = node.member("implementation");
            if (!isFmiImplementation(implementation) || fittedInUse(implementation)) continue;
            const auto label = nodeLabel(node);
            refuse("fmuUnavailable", "Node '" + label + "' runs an FMU, and this engine is built without FMI (the web edition): FMUs run in the desktop app "
                "and in the engine on its own.", MessageArguments().text("messageKey", "fmiResolver.unavailable").text("node", label));
        }
    }
    if (dropHostRequirements(document)) changed = true;
    return changed;
}

void describeFmuCommand(int, char**) {
    std::cerr << "FMU_UNAVAILABLE: This engine is built without FMI (the web edition).\n";
    exitImmediately(3);
}

void resolveFmusCommand(int, char**) {
    std::cerr << "FMU_UNAVAILABLE: This engine is built without FMI (the web edition).\n";
    exitImmediately(3);
}

void buildFmuCommand(int, char**) {
    std::cerr << "FMU_UNAVAILABLE: This engine is built without FMI (the web edition).\n";
    exitImmediately(3);
}

#else

namespace {

// ---- Files ------------------------------------------------------------------------------------------------------------------------------

std::filesystem::path pathOfUtf8(const std::string& text) { return std::filesystem::path(std::u8string(text.begin(), text.end())); }
std::string utf8OfPath(const std::filesystem::path& path) {
    const auto text = path.u8string();
    return std::string(text.begin(), text.end());
}
std::string genericUtf8(const std::filesystem::path& path) {
    const auto text = path.generic_u8string();
    return std::string(text.begin(), text.end());
}

std::optional<std::string> readBytes(const std::filesystem::path& path) {
    std::error_code error;
    if (!std::filesystem::is_regular_file(path, error)) return std::nullopt;
    std::ifstream stream(path, std::ios::binary);
    if (!stream) return std::nullopt;
    return std::string((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
}

bool isDirectory(const std::filesystem::path& path) {
    std::error_code error;
    return std::filesystem::is_directory(path, error) && !error;
}

std::string hexOf(const unsigned char* bytes, std::size_t length) {
    static constexpr char digits[] = "0123456789abcdef";
    std::string out(length * 2, '\0');
    for (std::size_t index = 0; index < length; ++index) {
        out[index * 2] = digits[bytes[index] >> 4];
        out[index * 2 + 1] = digits[bytes[index] & 15];
    }
    return out;
}

std::string sha256Hex(std::string_view bytes) {
    std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
    unsigned int length = 0;
    if (EVP_Digest(bytes.data(), bytes.size(), digest.data(), &length, EVP_sha256(), nullptr) != 1) throw std::runtime_error("SHA-256 failed");
    return hexOf(digest.data(), length);
}

// A SHA-256 fed in parts (headersSha256).
class Sha256 {
public:
    Sha256() : context_(EVP_MD_CTX_new()) {
        if (!context_ || EVP_DigestInit_ex(context_, EVP_sha256(), nullptr) != 1) {
            EVP_MD_CTX_free(context_);
            throw std::runtime_error("SHA-256 failed");
        }
    }
    ~Sha256() { EVP_MD_CTX_free(context_); }
    Sha256(const Sha256&) = delete;
    Sha256& operator=(const Sha256&) = delete;
    Sha256& update(std::string_view bytes) {
        if (EVP_DigestUpdate(context_, bytes.data(), bytes.size()) != 1) throw std::runtime_error("SHA-256 failed");
        return *this;
    }
    std::string hex() {
        std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
        unsigned int length = 0;
        if (EVP_DigestFinal_ex(context_, digest.data(), &length) != 1) throw std::runtime_error("SHA-256 failed");
        return hexOf(digest.data(), length);
    }

private:
    EVP_MD_CTX* context_;
};

// `path.resolve(root, ...)` starting with `root + sep`, with both absolute and normal.
std::filesystem::path normalAbsolute(const std::filesystem::path& path) {
    std::error_code error;
    auto absolute = std::filesystem::absolute(path, error);
    if (error) absolute = path;
    return absolute.lexically_normal();
}
bool strictlyInside(const std::filesystem::path& path, const std::filesystem::path& root) {
    const auto relative = path.lexically_relative(root);
    if (relative.empty()) return false;
    const auto first = *relative.begin();
    return first != ".." && first != "." && !relative.is_absolute();
}

// A path inside a folder, written with `/` (an archive's entry name, a file a record lists): not empty, no leading slash, backslash, colon
// or NUL, no `.` or `..` part (zip::readArchive's rule). Whatever the name came from, joined to the folder it stays in it.
bool safeRelativePath(std::string_view path) {
    if (path.empty() || path.front() == '/' || path.find_first_of(std::string_view("\\:\0", 3)) != std::string_view::npos) return false;
    std::size_t start = 0;
    for (;;) {
        const auto end = path.find('/', start);
        const auto part = path.substr(start, end == std::string_view::npos ? std::string_view::npos : end - start);
        if (part.empty() || part == "." || part == "..") return false;
        if (end == std::string_view::npos) return true;
        start = end + 1;
    }
}
// One name in a folder (a library file a build record names, a guid as a folder): a safe path of one part.
bool safeFileName(std::string_view name) { return safeRelativePath(name) && name.find('/') == std::string_view::npos; }

void writeWhole(const std::filesystem::path& path, std::string_view bytes) {
    std::ofstream stream(path, std::ios::binary | std::ios::trunc);
    if (!stream) throw std::runtime_error("could not create " + utf8OfPath(path));
    stream.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
    stream.close();
    if (!stream) throw std::runtime_error("could not write " + utf8OfPath(path));
}

std::string randomSuffix() {
    std::random_device device;
    std::mt19937_64 generator((static_cast<std::uint64_t>(device()) << 32) ^ static_cast<std::uint64_t>(std::chrono::steady_clock::now().time_since_epoch().count()));
    std::ostringstream text;
    text << std::hex << generator();
    return text.str();
}

// A report, written beside its place and then put there, so a reader never sees half of one (docs/engineCli.md).
void writeReport(const std::filesystem::path& path, std::string_view bytes) {
    const auto temporary = std::filesystem::path(path.native() + pathOfUtf8(".tmp-" + randomSuffix()).native());
    try {
        writeWhole(temporary, bytes);
    } catch (...) {
        std::error_code ignored;
        std::filesystem::remove(temporary, ignored);
        throw;
    }
    std::error_code error;
    std::filesystem::rename(temporary, path, error);
    if (error) {
        std::filesystem::remove(path, error);
        std::filesystem::rename(temporary, path, error);
        if (error) {
            std::filesystem::remove(temporary, error);
            throw std::runtime_error("could not put " + utf8OfPath(path) + " in place");
        }
    }
}

// ---- JavaScript's readings of text --------------------------------------------------------------------------------------------------

bool xmlSpace(char character) { return character == ' ' || character == '\t' || character == '\n' || character == '\r' || character == '\f' || character == '\v'; }

std::string trimmed(std::string_view text) { return jsonText::trim(text); }

// /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/ over the trimmed text, then Number().
std::optional<double> decimalNumber(const std::string& text) {
    const auto value = trimmed(text);
    if (!jsonText::isDecimalLiteral(value)) return std::nullopt;
    return std::strtod(value.c_str(), nullptr);
}

std::optional<double> numberAttribute(const std::string* text) { return text ? decimalNumber(*text) : std::nullopt; }

std::optional<std::string> textAttribute(const std::string* text) {
    if (!text) return std::nullopt;
    auto value = trimmed(*text);
    if (value.empty()) return std::nullopt;
    return value;
}

bool flag(const std::string* text) { return text && *text == "true"; }

// Number.parseInt(text, 10): leading white space, a sign and the digits that follow; nothing for no digits.
std::optional<double> parseInteger(const std::string* text) {
    if (!text) return std::nullopt;
    std::size_t at = 0;
    while (at < text->size() && xmlSpace((*text)[at])) ++at;
    bool negative = false;
    if (at < text->size() && ((*text)[at] == '+' || (*text)[at] == '-')) negative = (*text)[at++] == '-';
    double value = 0;
    std::size_t digits = 0;
    for (; at < text->size() && (*text)[at] >= '0' && (*text)[at] <= '9'; ++at, ++digits) value = value * 10 + ((*text)[at] - '0');
    if (!digits) return std::nullopt;
    return negative ? -value : value;
}

bool isWholeNumber(double value) { return std::isfinite(value) && std::floor(value) == value; }

// A variable's start value (src/fmiModelDescription.mjs startValue).
std::optional<double> startValue(const std::string* text, const std::string& type) {
    if (!text) return std::nullopt;
    const auto value = trimmed(*text);
    if (type == "Boolean") {
        if (value == "true" || value == "1") return 1.0;
        if (value == "false" || value == "0") return 0.0;
        return std::nullopt;
    }
    return decimalNumber(value);
}

// String(BigInt(text)) for text /^[-+]?\d+$/.
std::string canonicalInteger(const std::string& text) {
    std::size_t at = 0;
    bool negative = false;
    if (text[at] == '+' || text[at] == '-') negative = text[at++] == '-';
    while (at + 1 < text.size() && text[at] == '0') ++at;
    const auto digits = text.substr(at);
    if (digits == "0") return "0";
    return (negative ? "-" : "") + digits;
}

Value stringArray(const std::vector<std::string>& items) {
    auto array = Value::array();
    for (const auto& item : items) array.items.push_back(Value::ofString(item));
    return array;
}

// ---- Messages ---------------------------------------------------------------------------------------------------------------------------
// A sentence as the app says it in the person's language: its catalog key and values, a value a sentence of its own or a list (which the
// app joins with its separator). Written in English for the command line from the app's English catalog (src/locales/en/fmi.json).

Value message(const std::string& key, std::initializer_list<std::pair<const char*, Value>> values = {}) {
    auto object = Value::object();
    object.set("message", Value::ofString(key));
    auto valueObject = Value::object();
    for (const auto& [name, value] : values) valueObject.set(name, value);
    object.set("values", std::move(valueObject));
    return object;
}

const std::map<std::string, std::string>& englishCatalog() {
    static const std::map<std::string, std::string> catalog{
        {"fmiBinary.architectureList", "{first} and {last}"},
        {"fmiBinary.builtFor", "{path} is built for {architectures}"},
        {"fmiBinary.cannotRun", "This computer cannot run it: {problem}."},
        {"fmiBinary.noBinary", "it has no binary this computer ({machine}) can run"},
        {"fmiBinary.noBinaryRefused", "it has no binary this computer ({machine}) can run ({refused})"},
        {"fmiBinary.noBinaryRefusedTwo", "it has no binary this computer ({machine}) can run ({refused}; {other})"},
        {"fmiBinary.runs", "Runs {path}."},
        {"fmiBinary.runsOtherName", "Runs {path} (the FMI {version} name for this computer's binaries)."},
        {"fmiResolver.runsBuild", "Runs the build of its sources made on this computer ({library})."},
        {"fmiResolver.runsBuildInPlace", "Runs the build of its sources made on this computer ({library}), in place of its own binary."},
        {"fmuBuild.cvode", "it was exported by OpenModelica to integrate with CVODE, which needs the SUNDIALS library, and Konjugate does not build that yet. "
            "Export it with a fixed-step solver (OpenModelica's --fmiFlags=s:euler) to build it here"},
        {"fmuBuild.externalLibrary", "it needs the library {name} from this computer, and Konjugate does not build FMUs with libraries yet"},
        {"fmuBuild.language", "its sources are in {language}, and Konjugate builds C and C++ only"},
        {"fmuBuild.library", "it needs the library {name}, and Konjugate does not build FMUs with libraries yet"},
        {"fmuBuild.missingFile", "it lists {file}, which is not in its sources"},
        {"fmuBuild.noConfiguration", "its buildDescription.xml has no build configuration for {model}"},
        {"fmuBuild.noConfigurationOthers", "its buildDescription.xml has no build configuration for {model} (only for {others})"},
        {"fmuBuild.noRoot", "it has no <fmiBuildDescription> root element"},
        {"fmuBuild.noSources", "it lists no source file to compile"},
        {"fmuBuild.notXml", "it is not valid XML: {reason}"},
        {"fmuBuild.oldOpenModelica", "it was exported by OpenModelica {version}, and Konjugate keeps a recipe for OpenModelica 1.20 and later only"},
        {"fmuBuild.openModelicaGnuC", "OpenModelica's generated C uses GNU C extensions (an empty initializer for an array of unknown size) that MSVC does not compile"},
        {"fmuBuild.otherPlatforms", "its buildDescription.xml builds {model} for {platforms} only, not for this computer ({tuple})"},
        {"fmuBuild.refusedOption", "its build description asks the compiler for {option}, which Konjugate does not pass on"},
        {"fmuBuild.saysNothing", "it says nothing about building it"},
        {"fmuBuild.severalGeneral", "its buildDescription.xml has {count} build configurations for {model} without a platform, and FMI allows one"},
        {"fmuBuild.unreadable", "its buildDescription.xml cannot be read: {reason}"},
        {"fmuBuild.unsafeFile", "it lists {file}, which is not a path inside its sources"},
        {"fmuBuild.unsafeInclude", "it asks to include {directory}, which is not a folder inside its sources"},
        {"fmuBuild.otherCompiler", "Its build description asks for {asked}; Konjugate builds it with {used}."},
        {"fmuBuild.cannotBuild", "Konjugate cannot build {name}: {problem}."},
        {"fmuBuild.cannotBuildWith", "Konjugate cannot build {name} with {compiler}: {reason}. {install}"},
        {"fmuBuild.noInformation", "{name} carries no build information (no buildDescription.xml and no <SourceFiles>)."},
        {"fmuBuild.noCompilerMac", "Building this FMU needs Apple's command line tools. Open Terminal, run xcode-select --install, then add the FMU again."},
        {"fmuBuild.noCompilerWindows", "Building this FMU needs a C compiler. Install Visual Studio Build Tools with 'Desktop development with C++', or set a compiler in Settings › Providers."},
        {"fmuBuild.noCompilerLinux", "Building this FMU needs a C compiler. Install your distribution's build tools (for example sudo apt install build-essential), or set one in Settings › Providers."},
        {"fmuBuild.needsFlavor", "Building this FMU needs {compilers}, which this computer does not have. {install}"},
        {"fmuBuild.needsFlavorWindows", "Building this FMU needs {compilers}, which this computer does not have: install MinGW-w64's GCC (for example with MSYS2) or LLVM's clang, so that gcc or clang runs from a command prompt."},
        {"fmuBuild.overrideNoC", "The compiler set in Settings › Providers ({compiler}) has no C compiler Konjugate knows beside it. Set a clang++, g++ or cl.exe there."},
        {"fmuBuild.overrideCDoesNotRun", "The C compiler beside the one set in Settings › Providers ({compiler}) does not run. {install}"},
        {"fmuBuild.failed", "Konjugate could not build {name}: {message}"},
        {"fmuBuild.compilerSilent", "The compiler stopped without saying why."},
    };
    return catalog;
}

std::string englishOf(const Value& value);

std::string englishMessage(const Value& object) {
    const auto key = jsonText::stringOf(object.member("message"));
    const auto found = englishCatalog().find(key);
    std::string text = found == englishCatalog().end() ? key : found->second;
    const auto* values = object.member("values");
    std::string out;
    for (std::size_t at = 0; at < text.size(); ++at) {
        if (text[at] == '{') {
            const auto end = text.find('}', at);
            if (end != std::string::npos) {
                const auto name = text.substr(at + 1, end - at - 1);
                const auto* value = values ? values->member(name) : nullptr;
                out += value ? englishOf(*value) : "{" + name + "}";
                at = end;
                continue;
            }
        }
        out += text[at];
    }
    return out;
}

std::string englishOf(const Value& value) {
    if (value.isObject() && value.member("message")) return englishMessage(value);
    // A list said with "or", as en-GB's Intl.ListFormat disjunction says it: "GCC or clang", "a, b or c".
    if (const auto* either = value.isObject() ? value.member("or") : nullptr; either && either->isArray()) {
        std::string joined;
        const auto count = either->items.size();
        for (std::size_t index = 0; index < count; ++index) joined += (index == 0 ? "" : index + 1 == count ? " or " : ", ") + englishOf(either->items[index]);
        return joined;
    }
    if (value.isArray()) {
        std::string joined;
        for (std::size_t index = 0; index < value.items.size(); ++index) joined += (index ? ", " : "") + englishOf(value.items[index]);
        return joined;
    }
    return jsonText::stringOf(&value);
}

// ---- The model description (src/fmiModelDescription.mjs) -----------------------------------------------------------------------------

struct DescriptionError : std::runtime_error {
    DescriptionError(std::string keyGiven, const std::string& english, std::vector<std::pair<std::string, std::string>> valuesGiven = {})
        : std::runtime_error(english), key(std::move(keyGiven)), values(std::move(valuesGiven)) {}
    std::string key;
    std::vector<std::pair<std::string, std::string>> values;
};

const std::vector<std::string> fmi3TypeNames{"Float32", "Float64", "Int8", "UInt8", "Int16", "UInt16", "Int32", "UInt32", "Int64", "UInt64", "Boolean", "String",
    "Binary", "Enumeration", "Clock"};
const std::set<std::string> numericFmi2Types{"Real", "Integer", "Boolean", "Enumeration"};
const std::set<std::string> numericFmi3Types{"Float32", "Float64", "Int8", "UInt8", "Int16", "UInt16", "Int32", "UInt32", "Int64", "UInt64", "Boolean", "Enumeration"};
// Names fast-xml-parser always made arrays (isArray): an FMI 2.0 variable and FMI 3.0's typed variables.
bool alwaysArray(const std::string& name) { return name == "ScalarVariable" || std::find(fmi3TypeNames.begin(), fmi3TypeNames.end(), name) != fmi3TypeNames.end(); }

// `parent.Name` as the app read it, with the names it always made arrays read as arrays.
xml::Child childOf(const xml::Element* parent, const std::string& name) {
    if (!parent) return {};
    return xml::child(*parent, name);
}
// asArray(parent.Name): every element of the name.
std::vector<const xml::Element*> allOf(const xml::Element* parent, const std::string& name) { return parent ? parent->all(name) : std::vector<const xml::Element*>{}; }
// asArray(parent.Name)[0] (an empty element is "" there: present, but false).
const xml::Element* firstOf(const xml::Element* parent, const std::string& name) { return parent ? parent->first(name) : nullptr; }
// `root.Name` read as one element: the one element, or none (absent, or several, which the app read as an array without attributes).
const xml::Element* singleOf(const xml::Element* parent, const std::string& name) {
    if (!parent) return nullptr;
    if (alwaysArray(name)) return parent->first(name);
    return xml::child(*parent, name).single();
}
const std::string* attributeOf(const xml::Element* element, const std::string& name) { return element ? element->attribute(name) : nullptr; }

struct Variable {
    std::string name;
    double valueReference = 0;
    std::string causality;
    std::string type;
    std::string variability;
    std::optional<double> start;
    std::optional<std::string> description;
    std::optional<std::string> unit;
    std::optional<std::string> enumeration;
    std::optional<double> minimum;
    std::optional<double> maximum;
};

struct NotExposed {
    std::string name;
    std::string causality;
    std::string type;
};

struct ContinuousState {
    std::string name;
    double valueReference = 0;
    std::string derivativeName;
    double derivativeValueReference = 0;
    std::optional<double> start;
    std::optional<std::string> unit;
    std::optional<std::string> description;
    std::optional<std::vector<std::string>> dependencies;
    std::string key; // continuousStateKeys
};

struct ModelExchangeInfo {
    std::optional<std::string> modelIdentifier;
    bool needsCompletedIntegratorStep = true;
    bool canGetAndSetFMUState = false;
    bool canSerializeFMUState = false;
    bool canBeInstantiatedOnlyOncePerProcess = false;
    bool needsExecutionTool = false;
    bool providesDirectionalDerivatives = false;
    std::optional<std::vector<std::string>> sourceFiles;
    double numberOfEventIndicators = 0;
    std::vector<ContinuousState> continuousStates;
    // Each output's inputs at the same instant, by name; nullopt (or absent) for every input.
    std::map<std::string, std::optional<std::vector<std::string>>> outputDependencies;
};

struct CoSimulationInfo {
    bool fmi3 = false;
    std::optional<double> fixedInternalStepSize;
    bool canHandleVariableCommunicationStepSize = false;
    bool canSerializeFMUState = false;
    bool canBeInstantiatedOnlyOncePerProcess = false;
    bool needsExecutionTool = false;
};

struct Description {
    std::string fmiVersion;
    std::string guid;
    std::string modelName;
    std::string modelIdentifier;
    bool canGetAndSetFMUState = false;
    std::optional<ModelExchangeInfo> modelExchange;
    std::optional<CoSimulationInfo> coSimulation;
    std::vector<Variable> variables;
    std::vector<NotExposed> notExposed;
    Value units = Value::array();
    Value enumerations = Value::array();
    // modelInformation: description, author, version, copyright, license, generationTool, generationDateAndTime, defaultExperiment.
    std::vector<std::pair<std::string, Value>> information;
    std::optional<std::vector<std::string>> sourceFiles;
    const Value* info(const std::string& key) const {
        for (const auto& [name, value] : information) if (name == key) return &value;
        return nullptr;
    }
    bool fmi3() const { return fmiVersion.rfind("3.", 0) == 0; }
};

std::vector<std::string> fileNames(const xml::Element* sourceFilesParent) {
    std::vector<std::string> names;
    const auto sourceFiles = childOf(sourceFilesParent, "SourceFiles");
    if (!sourceFiles.truthy()) return names;
    for (const auto* file : allOf(sourceFiles.single(), "File")) if (const auto name = textAttribute(attributeOf(file, "name"))) names.push_back(*name);
    return names;
}

std::optional<ModelExchangeInfo> modelExchangeFlags(const xml::Element* element, bool fmi3) {
    if (!element || !element->truthy()) return std::nullopt;
    ModelExchangeInfo info;
    const std::string stateName = fmi3 ? "FMUState" : "FMUstate";
    info.modelIdentifier = textAttribute(element->attribute("modelIdentifier"));
    info.needsCompletedIntegratorStep = fmi3 ? !(element->attribute("needsCompletedIntegratorStep") && *element->attribute("needsCompletedIntegratorStep") == "false")
                                              : !(element->attribute("completedIntegratorStepNotNeeded") && *element->attribute("completedIntegratorStepNotNeeded") == "true");
    info.canGetAndSetFMUState = flag(element->attribute("canGetAndSet" + stateName));
    info.canSerializeFMUState = flag(element->attribute("canSerialize" + stateName));
    info.canBeInstantiatedOnlyOncePerProcess = flag(element->attribute("canBeInstantiatedOnlyOncePerProcess"));
    info.needsExecutionTool = flag(element->attribute("needsExecutionTool"));
    info.providesDirectionalDerivatives = flag(element->attribute(fmi3 ? "providesDirectionalDerivatives" : "providesDirectionalDerivative"));
    if (!fmi3 && childOf(element, "SourceFiles").truthy()) info.sourceFiles = fileNames(element);
    return info;
}

// A dependencies attribute as whole numbers: nullopt when absent (the standard's "depends on everything"), empty when empty.
std::optional<std::vector<double>> dependencyList(const std::string* text) {
    if (!text) return std::nullopt;
    std::vector<double> values;
    std::istringstream stream(trimmed(*text));
    std::string part;
    while (stream >> part) if (const auto value = parseInteger(&part)) values.push_back(*value);
    return values;
}

void fmi2ModelStructure(const xml::Element& root, const std::vector<const xml::Element*>& all, ModelExchangeInfo& info) {
    const auto* structure = singleOf(&root, "ModelStructure");
    const auto variableAt = [&](std::optional<double> index) -> const xml::Element* {
        if (!index || !isWholeNumber(*index) || *index < 1 || *index > static_cast<double>(all.size())) return nullptr;
        return all[static_cast<std::size_t>(*index) - 1];
    };
    const auto nameOf = [&](std::optional<double> index) -> std::optional<std::string> {
        const auto* variable = variableAt(index);
        const auto* name = variable ? variable->attribute("name") : nullptr;
        if (!name || name->empty()) return std::nullopt;
        return *name;
    };
    const auto names = [&](const std::optional<std::vector<double>>& list) -> std::optional<std::vector<std::string>> {
        if (!list) return std::nullopt;
        std::vector<std::string> out;
        for (const auto index : *list) if (const auto name = nameOf(index)) out.push_back(*name);
        return out;
    };
    for (const auto* unknown : allOf(singleOf(structure, "Derivatives"), "Unknown")) {
        const auto* derivative = variableAt(parseInteger(attributeOf(unknown, "index")));
        const auto* real = firstOf(derivative, "Real");
        const auto* state = variableAt(parseInteger(attributeOf(real, "derivative")));
        if (!derivative || !state) {
            const auto* index = attributeOf(unknown, "index");
            throw DescriptionError("fmiModelDescription.stateUnknown", "The FMU lists continuous state " + (index ? *index : std::string()) +
                " under <Derivatives> through a variable it does not declare as a derivative of a real variable.", {{"index", index ? *index : std::string()}});
        }
        const auto* stateReal = firstOf(state, "Real");
        ContinuousState entry;
        entry.name = state->attribute("name") ? *state->attribute("name") : std::string();
        entry.valueReference = parseInteger(state->attribute("valueReference")).value_or(std::nan(""));
        entry.derivativeName = derivative->attribute("name") ? *derivative->attribute("name") : std::string();
        entry.derivativeValueReference = parseInteger(derivative->attribute("valueReference")).value_or(std::nan(""));
        entry.start = startValue(attributeOf(stateReal, "start"), "Real");
        entry.unit = textAttribute(attributeOf(stateReal, "unit"));
        entry.description = textAttribute(state->attribute("description"));
        entry.dependencies = names(dependencyList(attributeOf(unknown, "dependencies")));
        info.continuousStates.push_back(std::move(entry));
    }
    for (const auto* unknown : allOf(singleOf(structure, "Outputs"), "Unknown")) {
        const auto name = nameOf(parseInteger(attributeOf(unknown, "index")));
        if (!name) continue;
        info.outputDependencies[*name] = names(dependencyList(attributeOf(unknown, "dependencies")));
    }
    info.numberOfEventIndicators = numberAttribute(root.attribute("numberOfEventIndicators")).value_or(0);
}

void fmi3ModelStructure(const xml::Element& root, ModelExchangeInfo& info) {
    const auto* structure = singleOf(&root, "ModelStructure");
    const auto* variables = singleOf(&root, "ModelVariables");
    std::map<double, std::pair<const xml::Element*, std::string>> byReference;
    for (const auto& typeName : fmi3TypeNames) {
        for (const auto* variable : allOf(variables, typeName)) {
            const auto reference = parseInteger(variable->attribute("valueReference"));
            if (reference && isWholeNumber(*reference)) byReference[*reference] = {variable, typeName};
        }
    }
    const auto found = [&](std::optional<double> reference) -> const std::pair<const xml::Element*, std::string>* {
        if (!reference) return nullptr;
        const auto at = byReference.find(*reference);
        return at == byReference.end() ? nullptr : &at->second;
    };
    const auto nameOf = [&](double reference) -> std::optional<std::string> {
        const auto* entry = found(reference);
        const auto* name = entry ? entry->first->attribute("name") : nullptr;
        if (!name || name->empty()) return std::nullopt;
        return *name;
    };
    const auto names = [&](const std::optional<std::vector<double>>& list) -> std::optional<std::vector<std::string>> {
        if (!list) return std::nullopt;
        std::vector<std::string> out;
        for (const auto reference : *list) if (const auto name = nameOf(reference)) out.push_back(*name);
        return out;
    };
    for (const auto* entry : allOf(structure, "ContinuousStateDerivative")) {
        const auto reference = parseInteger(entry->attribute("valueReference"));
        const auto* derivative = found(reference);
        const auto* state = derivative ? found(parseInteger(derivative->first->attribute("derivative"))) : nullptr;
        if (!derivative || !state) {
            const auto* index = entry->attribute("valueReference");
            throw DescriptionError("fmiModelDescription.stateUnknown", "The FMU lists continuous state " + (index ? *index : std::string()) +
                " under <Derivatives> through a variable it does not declare as a derivative of a real variable.", {{"index", index ? *index : std::string()}});
        }
        ContinuousState item;
        item.name = state->first->attribute("name") ? *state->first->attribute("name") : std::string();
        item.valueReference = parseInteger(state->first->attribute("valueReference")).value_or(std::nan(""));
        item.derivativeName = derivative->first->attribute("name") ? *derivative->first->attribute("name") : std::string();
        item.derivativeValueReference = *reference;
        item.start = startValue(state->first->attribute("start"), state->second);
        item.unit = textAttribute(state->first->attribute("unit"));
        item.description = textAttribute(state->first->attribute("description"));
        item.dependencies = names(dependencyList(entry->attribute("dependencies")));
        info.continuousStates.push_back(std::move(item));
    }
    for (const auto* entry : allOf(structure, "Output")) {
        const auto reference = parseInteger(entry->attribute("valueReference"));
        const auto name = reference ? nameOf(*reference) : std::nullopt;
        if (!name) continue;
        info.outputDependencies[*name] = names(dependencyList(entry->attribute("dependencies")));
    }
    info.numberOfEventIndicators = static_cast<double>(allOf(structure, "EventIndicator").size());
}

std::optional<ModelExchangeInfo> modelExchangePart(const xml::Element& root, bool fmi3) {
    auto info = modelExchangeFlags(firstOf(&root, "ModelExchange"), fmi3);
    if (!info) return std::nullopt;
    if (!info->modelIdentifier) throw DescriptionError("fmiModelDescription.noModelIdentifier", "modelDescription.xml's <CoSimulation> element has no modelIdentifier.");
    if (fmi3) fmi3ModelStructure(root, *info);
    else {
        const auto* variables = singleOf(&root, "ModelVariables");
        fmi2ModelStructure(root, allOf(variables, "ScalarVariable"), *info);
    }
    return info;
}

std::vector<std::pair<std::string, Value>> modelInformation(const xml::Element& root) {
    std::vector<std::pair<std::string, Value>> information;
    for (const auto* name : {"description", "author", "version", "copyright", "license", "generationTool", "generationDateAndTime"}) {
        if (const auto text = textAttribute(root.attribute(name))) information.emplace_back(name, Value::ofString(*text));
    }
    const auto* experiment = firstOf(&root, "DefaultExperiment");
    if (experiment && experiment->truthy()) {
        auto values = Value::object();
        for (const auto* name : {"startTime", "stopTime", "stepSize", "tolerance"}) {
            if (const auto number = numberAttribute(experiment->attribute(name))) values.set(name, Value::ofNumber(*number));
        }
        if (!values.members.empty()) information.emplace_back("defaultExperiment", std::move(values));
    }
    return information;
}

Value enumerationDefinitions(const xml::Element& root, bool fmi3) {
    auto result = Value::array();
    std::vector<std::pair<std::string, const xml::Element*>> types;
    const auto* definitions = singleOf(&root, "TypeDefinitions");
    if (!fmi3) {
        for (const auto* type : allOf(definitions, "SimpleType")) {
            const auto name = textAttribute(type->attribute("name"));
            const auto* node = firstOf(type, "Enumeration");
            if (name && node && node->truthy()) types.emplace_back(*name, node);
        }
    } else {
        for (const auto* type : allOf(definitions, "EnumerationType")) {
            const auto name = textAttribute(type->attribute("name"));
            if (name && type->truthy()) types.emplace_back(*name, type);
        }
    }
    static const std::regex integer(R"(^[-+]?\d+$)");
    for (const auto& [name, node] : types) {
        auto items = Value::array();
        for (const auto* item : node->all("Item")) {
            const auto itemName = textAttribute(item->attribute("name"));
            const auto* raw = item->attribute("value");
            if (!itemName || !raw) continue;
            const auto value = trimmed(*raw);
            if (!std::regex_match(value, integer)) continue;
            auto entry = Value::object();
            entry.set("name", Value::ofString(*itemName));
            entry.set("value", Value::ofString(canonicalInteger(value)));
            items.items.push_back(std::move(entry));
        }
        if (items.items.empty()) continue;
        auto entry = Value::object();
        entry.set("name", Value::ofString(name));
        entry.set("items", std::move(items));
        result.items.push_back(std::move(entry));
    }
    return result;
}

Value unitDefinitions(const xml::Element& root) {
    auto result = Value::array();
    for (const auto* unit : allOf(singleOf(&root, "UnitDefinitions"), "Unit")) {
        const auto name = textAttribute(unit->attribute("name"));
        if (!name) continue;
        auto entry = Value::object();
        entry.set("name", Value::ofString(*name));
        const auto* base = firstOf(unit, "BaseUnit");
        if (base) {
            auto baseUnit = Value::object();
            for (const auto* exponent : {"kg", "m", "s", "A", "K", "mol", "cd", "rad"}) {
                const auto value = numberAttribute(base->attribute(exponent));
                if (value && isWholeNumber(*value)) baseUnit.set(exponent, Value::ofNumber(*value));
            }
            if (const auto factor = numberAttribute(base->attribute("factor"))) baseUnit.set("factor", Value::ofNumber(*factor));
            if (const auto offset = numberAttribute(base->attribute("offset"))) baseUnit.set("offset", Value::ofNumber(*offset));
            entry.set("baseUnit", std::move(baseUnit));
        }
        result.items.push_back(std::move(entry));
    }
    return result;
}

std::optional<double> konjugateFixedStep(const xml::Element& root) {
    const xml::Element* tool = nullptr;
    for (const auto* item : allOf(singleOf(&root, "VendorAnnotations"), "Tool")) {
        if (const auto* name = item->attribute("name"); name && *name == "Konjugate") { tool = item; break; }
    }
    if (const auto step = numberAttribute(attributeOf(firstOf(tool, "Konjugate"), "fixedInternalStepSize"))) return step;
    return numberAttribute(attributeOf(firstOf(tool, "CoSimulation"), "fixedInternalStepSize"));
}

void variableDetails(Variable& variable, const xml::Element& typed, const xml::Element& raw, const std::map<std::string, std::string>& unitsByType, bool isEnumeration) {
    variable.description = textAttribute(raw.attribute("description"));
    const auto* declaredType = typed.attribute("declaredType");
    variable.unit = textAttribute(typed.attribute("unit"));
    if (!variable.unit && declaredType && !declaredType->empty()) {
        if (const auto found = unitsByType.find(*declaredType); found != unitsByType.end()) variable.unit = found->second;
    }
    if (isEnumeration) variable.enumeration = textAttribute(declaredType);
    variable.minimum = numberAttribute(typed.attribute("min"));
    variable.maximum = numberAttribute(typed.attribute("max"));
}

const std::set<std::string> bindableCausalities{"input", "output", "parameter"};

Description parseFmi2(const xml::Element& root) {
    const auto* coSimulation = childOf(&root, "CoSimulation").truthy() ? &root : nullptr;
    const auto coSimulationChild = childOf(&root, "CoSimulation");
    if (!coSimulationChild.truthy() && !childOf(&root, "ModelExchange").truthy()) {
        throw DescriptionError("fmiModelDescription.noCoSimulation", "This FMU declares neither Co-Simulation nor Model Exchange, the two ways Konjugate runs FMUs.");
    }
    Description description;
    description.fmiVersion = "2.0";
    const auto* guid = root.attribute("guid");
    if (!guid || guid->empty()) throw DescriptionError("fmiModelDescription.noGuid", "modelDescription.xml has no guid.");
    description.guid = *guid;
    const std::string* identifier = coSimulation ? coSimulationChild.attribute("modelIdentifier") : attributeOf(firstOf(&root, "ModelExchange"), "modelIdentifier");
    if (!identifier || identifier->empty()) throw DescriptionError("fmiModelDescription.noModelIdentifier", "modelDescription.xml's <CoSimulation> element has no modelIdentifier.");
    description.modelIdentifier = *identifier;
    std::map<std::string, std::string> unitsByType;
    for (const auto* type : allOf(singleOf(&root, "TypeDefinitions"), "SimpleType")) {
        const auto* name = type->attribute("name");
        const auto unit = textAttribute(attributeOf(firstOf(type, "Real"), "unit"));
        if (name && !name->empty() && unit) unitsByType[*name] = *unit;
    }
    for (const auto* raw : allOf(singleOf(&root, "ModelVariables"), "ScalarVariable")) {
        const auto* causalityText = raw->attribute("causality");
        const std::string causality = causalityText && !causalityText->empty() ? *causalityText : "local";
        if (!bindableCausalities.contains(causality)) continue;
        const auto* name = raw->attribute("name");
        if (!name || name->empty()) throw DescriptionError("fmiModelDescription.scalarVariableNoName", "A <ScalarVariable> is missing its name.");
        const auto* referenceText = raw->attribute("valueReference");
        if (!referenceText) throw DescriptionError("fmiModelDescription.noValueReference", "Variable '" + *name + "' is missing its valueReference.", {{"name", *name}});
        const auto reference = parseInteger(referenceText);
        if (!reference || !isWholeNumber(*reference) || *reference < 0 || *reference > 4294967295.0) {
            throw DescriptionError("fmiModelDescription.invalidValueReference", "Variable '" + *name + "' has an invalid valueReference.", {{"name", *name}});
        }
        std::string type;
        for (const auto* candidate : {"Real", "Integer", "Boolean", "String", "Enumeration"}) {
            if (raw->first(candidate)) { type = candidate; break; }
        }
        if (!numericFmi2Types.contains(type)) {
            description.notExposed.push_back({*name, causality, type.empty() ? "unknown" : type});
            continue;
        }
        const xml::Element* typed = (type == "Boolean" || type == "Enumeration") ? raw->first(type) : xml::child(*raw, type).single();
        static const xml::Element empty;
        Variable variable;
        variable.name = *name;
        variable.valueReference = *reference;
        variable.causality = causality;
        variable.type = type;
        const auto* variability = raw->attribute("variability");
        variable.variability = variability && !variability->empty() ? *variability : "continuous";
        variable.start = startValue(attributeOf(typed, "start"), type);
        variableDetails(variable, typed ? *typed : empty, *raw, unitsByType, type == "Enumeration");
        description.variables.push_back(std::move(variable));
    }
    description.units = unitDefinitions(root);
    description.enumerations = enumerationDefinitions(root, false);
    description.modelExchange = modelExchangePart(root, false);
    const auto* modelName = root.attribute("modelName");
    description.modelName = modelName && !modelName->empty() ? *modelName : description.modelIdentifier;
    description.canGetAndSetFMUState = coSimulation ? flag(coSimulationChild.attribute("canGetAndSetFMUstate"))
                                                    : (description.modelExchange && description.modelExchange->canGetAndSetFMUState);
    description.information = modelInformation(root);
    if (coSimulation) {
        const auto* element = coSimulationChild.single();
        if (element && childOf(element, "SourceFiles").truthy()) description.sourceFiles = fileNames(element);
        CoSimulationInfo info;
        info.fixedInternalStepSize = konjugateFixedStep(root);
        info.canHandleVariableCommunicationStepSize = flag(coSimulationChild.attribute("canHandleVariableCommunicationStepSize"));
        info.canSerializeFMUState = flag(coSimulationChild.attribute("canSerializeFMUstate"));
        info.canBeInstantiatedOnlyOncePerProcess = flag(coSimulationChild.attribute("canBeInstantiatedOnlyOncePerProcess"));
        info.needsExecutionTool = flag(coSimulationChild.attribute("needsExecutionTool"));
        description.coSimulation = info;
    }
    return description;
}

Description parseFmi3(const xml::Element& root) {
    const auto coSimulationChild = childOf(&root, "CoSimulation");
    const bool coSimulation = coSimulationChild.truthy();
    if (!coSimulation && !childOf(&root, "ModelExchange").truthy()) {
        throw DescriptionError("fmiModelDescription.noCoSimulation", "This FMU declares neither Co-Simulation nor Model Exchange, the two ways Konjugate runs FMUs.");
    }
    Description description;
    description.fmiVersion = "3.0";
    const auto* token = root.attribute("instantiationToken");
    if (!token || token->empty()) throw DescriptionError("fmiModelDescription.noInstantiationToken", "modelDescription.xml has no instantiationToken.");
    description.guid = *token;
    const std::string* identifier = coSimulation ? coSimulationChild.attribute("modelIdentifier") : attributeOf(firstOf(&root, "ModelExchange"), "modelIdentifier");
    if (!identifier || identifier->empty()) throw DescriptionError("fmiModelDescription.noModelIdentifier", "modelDescription.xml's <CoSimulation> element has no modelIdentifier.");
    description.modelIdentifier = *identifier;
    std::map<std::string, std::string> unitsByType;
    if (const auto* definitions = singleOf(&root, "TypeDefinitions")) {
        // Object.entries of the definitions: each element name once, in the order it first appears.
        std::vector<std::string> order;
        for (const auto& item : definitions->children) if (std::find(order.begin(), order.end(), item.name) == order.end()) order.push_back(item.name);
        for (const auto& elementName : order) {
            if (elementName.size() < 4 || elementName.compare(elementName.size() - 4, 4, "Type") != 0) continue;
            for (const auto* type : definitions->all(elementName)) {
                const auto* name = type->attribute("name");
                const auto unit = textAttribute(type->attribute("unit"));
                if (name && !name->empty() && unit) unitsByType[*name] = *unit;
            }
        }
    }
    const auto* variables = singleOf(&root, "ModelVariables");
    for (const auto& typeName : fmi3TypeNames) {
        for (const auto* raw : allOf(variables, typeName)) {
            const auto* causalityText = raw->attribute("causality");
            const std::string causality = causalityText && !causalityText->empty() ? *causalityText : "local";
            if (!bindableCausalities.contains(causality)) continue;
            const auto* name = raw->attribute("name");
            if (!name || name->empty()) throw DescriptionError("fmiModelDescription.variableNoName", "A model variable is missing its name.");
            const bool dimension = raw->first("Dimension") != nullptr;
            if (dimension || !numericFmi3Types.contains(typeName)) {
                description.notExposed.push_back({*name, causality, dimension ? typeName + " array" : typeName});
                continue;
            }
            const auto* referenceText = raw->attribute("valueReference");
            if (!referenceText) throw DescriptionError("fmiModelDescription.noValueReference", "Variable '" + *name + "' is missing its valueReference.", {{"name", *name}});
            const auto reference = parseInteger(referenceText);
            if (!reference || !isWholeNumber(*reference) || *reference < 0 || *reference > 4294967295.0) {
                throw DescriptionError("fmiModelDescription.invalidValueReference", "Variable '" + *name + "' has an invalid valueReference.", {{"name", *name}});
            }
            Variable variable;
            variable.name = *name;
            variable.valueReference = *reference;
            variable.causality = causality;
            variable.type = typeName;
            const auto* variability = raw->attribute("variability");
            variable.variability = variability && !variability->empty() ? *variability : (typeName.rfind("Float", 0) == 0 ? "continuous" : "discrete");
            variable.start = startValue(raw->attribute("start"), typeName);
            variableDetails(variable, *raw, *raw, unitsByType, typeName == "Enumeration");
            description.variables.push_back(std::move(variable));
        }
    }
    description.units = unitDefinitions(root);
    description.enumerations = enumerationDefinitions(root, true);
    description.modelExchange = modelExchangePart(root, true);
    const auto* modelName = root.attribute("modelName");
    description.modelName = modelName && !modelName->empty() ? *modelName : description.modelIdentifier;
    description.canGetAndSetFMUState = coSimulation ? flag(coSimulationChild.attribute("canGetAndSetFMUState"))
                                                    : (description.modelExchange && description.modelExchange->canGetAndSetFMUState);
    description.information = modelInformation(root);
    if (coSimulation) {
        CoSimulationInfo info;
        info.fmi3 = true;
        info.canHandleVariableCommunicationStepSize = flag(coSimulationChild.attribute("canHandleVariableCommunicationStepSize"));
        info.fixedInternalStepSize = numberAttribute(coSimulationChild.attribute("fixedInternalStepSize"));
        info.canSerializeFMUState = flag(coSimulationChild.attribute("canSerializeFMUState"));
        info.canBeInstantiatedOnlyOncePerProcess = flag(coSimulationChild.attribute("canBeInstantiatedOnlyOncePerProcess"));
        info.needsExecutionTool = flag(coSimulationChild.attribute("needsExecutionTool"));
        description.coSimulation = info;
    }
    return description;
}

Description parseModelDescription(std::string_view xmlText) {
    std::vector<xml::Element> roots;
    try {
        roots = xml::parse(xmlText);
    } catch (const xml::ParseError& error) {
        throw DescriptionError("fmiModelDescription.notXml", std::string("modelDescription.xml is not valid XML: ") + error.what(), {{"reason", error.what()}});
    }
    const xml::Element* root = nullptr;
    std::size_t count = 0;
    for (const auto& element : roots) if (element.name == "fmiModelDescription") { if (!root) root = &element; ++count; }
    if (!root || count > 1 || !root->truthy()) throw DescriptionError("fmiModelDescription.noRoot", "modelDescription.xml has no <fmiModelDescription> root element.");
    const auto* version = root->attribute("fmiVersion");
    const std::string fmiVersion = version ? *version : std::string();
    if (fmiVersion.rfind("2.", 0) == 0) return parseFmi2(*root);
    if (fmiVersion.rfind("3.", 0) == 0) return parseFmi3(*root);
    throw DescriptionError(fmiVersion.empty() ? "fmiModelDescription.versionMissing" : "fmiModelDescription.unsupportedVersion",
        "Unsupported fmiVersion '" + (fmiVersion.empty() ? std::string("(missing)") : fmiVersion) + "' -- Konjugate import supports FMI 2.0 and 3.0.", {{"version", fmiVersion}});
}

std::vector<std::string> fmuInterfaces(const Description& description) {
    std::vector<std::string> interfaces;
    if (description.coSimulation) interfaces.emplace_back("coSimulation");
    if (description.modelExchange) interfaces.emplace_back("modelExchange");
    return interfaces;
}

std::string chosenFmuInterface(const Description& description, const std::string& requested) {
    if (requested == "modelExchange" && description.modelExchange) return "modelExchange";
    return description.coSimulation ? "coSimulation" : "modelExchange";
}

std::optional<std::string> interfaceModelIdentifier(const Description& description, const std::string& fmuInterface) {
    if (fmuInterface == "modelExchange" && description.modelExchange) return description.modelExchange->modelIdentifier;
    return description.modelIdentifier;
}

// ---- Which binary this computer runs (src/fmiBinary.mjs) ------------------------------------------------------------------------------

struct Machine {
    std::string architecture; // FMI 3.0's name: aarch64, x86_64, x86
    std::string tupleSystem;  // darwin, linux, windows
    std::string legacySystem; // darwin, linux, win
    std::string extension;    // .dylib, .so, .dll
};

const Machine& thisMachine() {
    static const Machine machine = [] {
        Machine value;
#if defined(__aarch64__) || defined(_M_ARM64)
        value.architecture = "aarch64";
#elif defined(__x86_64__) || defined(_M_X64)
        value.architecture = "x86_64";
#elif defined(__i386__) || defined(_M_IX86)
        value.architecture = "x86";
#elif defined(__arm__) || defined(_M_ARM)
        value.architecture = "arm";
#else
        value.architecture = "unknown";
#endif
#if defined(_WIN32)
        value.tupleSystem = "windows"; value.legacySystem = "win"; value.extension = ".dll";
#elif defined(__APPLE__)
        value.tupleSystem = "darwin"; value.legacySystem = "darwin"; value.extension = ".dylib";
#else
        value.tupleSystem = "linux"; value.legacySystem = "linux"; value.extension = ".so";
#endif
        return value;
    }();
    return machine;
}

std::string platformTuple() { return thisMachine().architecture + "-" + thisMachine().tupleSystem; }

std::vector<std::string> binaryDirectoryCandidates(const std::string& fmiVersion) {
    const auto& machine = thisMachine();
    const auto tuple = machine.architecture + "-" + machine.tupleSystem;
    const auto legacy = machine.legacySystem + (machine.architecture == "x86" || machine.architecture == "arm" ? "32" : "64");
    if (fmiVersion.rfind("3.", 0) == 0) return {tuple, legacy};
    return {legacy, tuple};
}

std::optional<std::vector<std::string>> binaryArchitectures(std::string_view bytes) {
    if (bytes.size() < 8) return std::nullopt;
    const auto byte = [&](std::size_t at) { return static_cast<std::uint32_t>(static_cast<unsigned char>(bytes[at])); };
    const auto big32 = [&](std::size_t at) { return (byte(at) << 24) | (byte(at + 1) << 16) | (byte(at + 2) << 8) | byte(at + 3); };
    const auto little32 = [&](std::size_t at) { return byte(at) | (byte(at + 1) << 8) | (byte(at + 2) << 16) | (byte(at + 3) << 24); };
    const auto little16 = [&](std::size_t at) { return byte(at) | (byte(at + 1) << 8); };
    const auto big16 = [&](std::size_t at) { return (byte(at) << 8) | byte(at + 1); };
    const auto machO = [](std::uint32_t type) -> std::optional<std::string> {
        if (type == 0x01000007) return "x86_64";
        if (type == 0x0100000c) return "aarch64";
        if (type == 7) return "x86";
        if (type == 12) return "arm";
        return std::nullopt;
    };
    const auto magic = big32(0);
    if (magic == 0xcffaedfe || magic == 0xcefaedfe) {
        const auto name = machO(little32(4));
        if (!name) return std::nullopt;
        return std::vector<std::string>{*name};
    }
    if (magic == 0xcafebabe || magic == 0xcafebabf) {
        const auto count = big32(4);
        const std::size_t entrySize = magic == 0xcafebabe ? 20 : 32;
        if (count == 0 || count > 32 || 8 + count * entrySize > bytes.size()) return std::nullopt;
        std::vector<std::string> names;
        for (std::uint32_t index = 0; index < count; ++index) if (const auto name = machO(big32(8 + index * entrySize))) names.push_back(*name);
        if (names.empty()) return std::nullopt;
        return names;
    }
    if (magic == 0x7f454c46 && bytes.size() >= 20) {
        const bool littleEndian = byte(5) != 2;
        const auto machine = littleEndian ? little16(18) : big16(18);
        std::optional<std::string> name;
        if (machine == 62) name = "x86_64"; else if (machine == 183) name = "aarch64"; else if (machine == 3) name = "x86"; else if (machine == 40) name = "arm";
        if (!name) return std::nullopt;
        return std::vector<std::string>{*name};
    }
    if (byte(0) == 0x4d && byte(1) == 0x5a && bytes.size() >= 0x40) {
        const auto offset = little32(0x3c);
        if (static_cast<std::size_t>(offset) + 6 > bytes.size() || big32(offset) != 0x50450000) return std::nullopt;
        const auto machine = little16(offset + 4);
        std::optional<std::string> name;
        if (machine == 0x8664) name = "x86_64"; else if (machine == 0xaa64) name = "aarch64"; else if (machine == 0x14c) name = "x86"; else if (machine == 0x1c4) name = "arm";
        if (!name) return std::nullopt;
        return std::vector<std::string>{*name};
    }
    return std::nullopt;
}

// Where an FMU's files are read from: an installed folder, or an archive's entries.
struct FmuFiles {
    std::filesystem::path root;             // an installed (or unpacked) FMU's folder
    const std::vector<zip::Entry>* entries = nullptr; // an archive's
    std::optional<std::string> read(const std::string& relativePath) const {
        if (entries) {
            for (const auto& entry : *entries) if (entry.name == relativePath) return entry.bytes;
            return std::nullopt;
        }
        // A name made from what the FMU says (its modelIdentifier) is read only when it stays inside the FMU's folder.
        if (!safeRelativePath(relativePath)) return std::nullopt;
        return readBytes(root / pathOfUtf8(relativePath));
    }
};

struct ChosenBinary {
    bool found = false;
    std::string directory;
    std::string relativePath;
    std::string bytes;
    bool standardName = false;
    Value problem; // the reason none runs, a message
    std::string machine;
};

ChosenBinary chooseFmuBinary(const Description& description, const FmuFiles& files, std::optional<std::string> modelIdentifier = std::nullopt) {
    if (!modelIdentifier) modelIdentifier = description.modelIdentifier;
    const auto& machine = thisMachine();
    const auto candidates = binaryDirectoryCandidates(description.fmiVersion);
    std::vector<Value> refused;
    for (std::size_t index = 0; index < candidates.size(); ++index) {
        const auto relativePath = "binaries/" + candidates[index] + "/" + (modelIdentifier ? *modelIdentifier : std::string("undefined")) + machine.extension;
        auto bytes = files.read(relativePath);
        if (!bytes) continue;
        const auto architectures = binaryArchitectures(*bytes);
        if (architectures && std::find(architectures->begin(), architectures->end(), machine.architecture) == architectures->end()) {
            Value list = architectures->size() == 1 ? Value::ofString(architectures->front()) : Value();
            if (architectures->size() > 1) {
                std::string first;
                for (std::size_t item = 0; item + 1 < architectures->size(); ++item) first += (item ? ", " : "") + (*architectures)[item];
                list = message("fmiBinary.architectureList", {{"first", Value::ofString(first)}, {"last", Value::ofString(architectures->back())}});
            }
            refused.push_back(message("fmiBinary.builtFor", {{"path", Value::ofString(relativePath)}, {"architectures", list}}));
            continue;
        }
        ChosenBinary chosen;
        chosen.found = true;
        chosen.directory = candidates[index];
        chosen.relativePath = relativePath;
        chosen.bytes = std::move(*bytes);
        chosen.standardName = index == 0;
        return chosen;
    }
    ChosenBinary none;
    none.machine = machine.architecture + "-" + machine.tupleSystem;
    const auto machineValue = Value::ofString(none.machine);
    if (refused.size() >= 2) none.problem = message("fmiBinary.noBinaryRefusedTwo", {{"machine", machineValue}, {"refused", refused[0]}, {"other", refused[1]}});
    else if (refused.size() == 1) none.problem = message("fmiBinary.noBinaryRefused", {{"machine", machineValue}, {"refused", refused[0]}});
    else none.problem = message("fmiBinary.noBinary", {{"machine", machineValue}});
    return none;
}

// ---- What an FMU says about building it (src/fmuBuildInformation.mjs, src/fmuRecipes.mjs) ---------------------------------------------

struct Definition {
    std::string name;
    std::optional<std::string> value;
};
struct SourceFileSet {
    std::optional<std::string> name;
    std::optional<std::string> language;
    std::optional<std::string> compiler;
    std::optional<std::string> compilerOptions;
    std::vector<std::string> sourceFiles;
    std::vector<Definition> definitions;
    std::vector<std::string> includeDirectories;
};
struct Library {
    std::optional<std::string> name;
    bool external = false;
};
struct Configuration {
    std::optional<std::string> modelIdentifier;
    std::optional<std::string> platform;
    std::vector<SourceFileSet> sourceFileSets;
    std::vector<Library> libraries;
};

struct Recipe {
    std::string name;
    int version = 0;
    std::vector<std::string> definitions;
    std::vector<std::string> includeDirectories;
    std::vector<std::string> libraries;
    bool threads = false;
    std::vector<std::string> compiles;
    std::vector<std::string> leavesOut;
    std::vector<std::string> compilerFlavors;
    bool openModelica = false;
    bool konjugate = false;
    std::map<std::string, std::vector<std::string>> compilerOptions; // clang, gcc, msvc
};

struct Exporter {
    std::string id;
    std::string name;
    std::string version;
};

struct BuildInformation {
    std::string from;
    std::string fmuInterface;
    std::optional<std::string> modelIdentifier;
    std::string platform;
    std::optional<Configuration> configuration;
    double sourceFileCount = 0;
    std::string language;
    std::optional<Exporter> exporter;
    std::optional<Recipe> recipe;
    std::vector<Value> problems; // messages
};

std::optional<std::string> textOf(const std::string* value) {
    if (!value) return std::nullopt;
    auto text = trimmed(*value);
    if (text.empty()) return std::nullopt;
    return text;
}

struct BuildDescriptionError : std::runtime_error {
    explicit BuildDescriptionError(Value messageGiven) : std::runtime_error(englishOf(messageGiven)), reason(std::move(messageGiven)) {}
    Value reason;
};

std::vector<Configuration> parseBuildDescription(std::string_view xmlText) {
    std::vector<xml::Element> roots;
    try {
        roots = xml::parse(xmlText);
    } catch (const xml::ParseError& error) {
        throw BuildDescriptionError(message("fmuBuild.notXml", {{"reason", Value::ofString(error.what())}}));
    }
    const xml::Element* root = nullptr;
    for (const auto& element : roots) if (element.name == "fmiBuildDescription") { root = &element; break; }
    if (!root || !root->truthy()) throw BuildDescriptionError(message("fmuBuild.noRoot"));
    std::vector<Configuration> configurations;
    for (const auto* configuration : root->all("BuildConfiguration")) {
        Configuration entry;
        entry.modelIdentifier = textOf(configuration->attribute("modelIdentifier"));
        entry.platform = textOf(configuration->attribute("platform"));
        for (const auto* set : configuration->all("SourceFileSet")) {
            SourceFileSet files;
            files.name = textOf(set->attribute("name"));
            files.language = textOf(set->attribute("language"));
            files.compiler = textOf(set->attribute("compiler"));
            files.compilerOptions = textOf(set->attribute("compilerOptions"));
            for (const auto* file : set->all("SourceFile")) if (const auto name = textOf(file->attribute("name"))) files.sourceFiles.push_back(*name);
            for (const auto* definition : set->all("PreprocessorDefinition")) {
                if (const auto name = textOf(definition->attribute("name"))) files.definitions.push_back({*name, textOf(definition->attribute("value"))});
            }
            for (const auto* directory : set->all("IncludeDirectory")) if (const auto name = textOf(directory->attribute("name"))) files.includeDirectories.push_back(*name);
            entry.sourceFileSets.push_back(std::move(files));
        }
        for (const auto* library : configuration->all("Library")) {
            const auto* external = library->attribute("external");
            entry.libraries.push_back({textOf(library->attribute("name")), external && *external == "true"});
        }
        configurations.push_back(std::move(entry));
    }
    return configurations;
}

Value optionalText(const std::optional<std::string>& text) { return text ? Value::ofString(*text) : Value(); }

struct ChosenConfiguration {
    std::optional<Configuration> configuration;
    std::optional<Value> problem;
};

ChosenConfiguration chooseBuildConfiguration(const std::vector<Configuration>& configurations, const std::optional<std::string>& modelIdentifier, const std::string& tuple) {
    std::vector<const Configuration*> own;
    for (const auto& configuration : configurations) if (configuration.modelIdentifier == modelIdentifier) own.push_back(&configuration);
    const auto model = modelIdentifier ? Value::ofString(*modelIdentifier) : Value::ofString("undefined");
    if (own.empty()) {
        std::vector<std::string> others;
        for (const auto& configuration : configurations) {
            if (configuration.modelIdentifier && std::find(others.begin(), others.end(), *configuration.modelIdentifier) == others.end()) others.push_back(*configuration.modelIdentifier);
        }
        if (!others.empty()) return {std::nullopt, message("fmuBuild.noConfigurationOthers", {{"model", model}, {"others", stringArray(others)}})};
        return {std::nullopt, message("fmuBuild.noConfiguration", {{"model", model}})};
    }
    for (const auto* configuration : own) if (configuration->platform && *configuration->platform == tuple) return {*configuration, std::nullopt};
    std::vector<const Configuration*> general;
    for (const auto* configuration : own) if (!configuration->platform) general.push_back(configuration);
    if (general.size() == 1) return {*general.front(), std::nullopt};
    if (general.size() > 1) return {std::nullopt, message("fmuBuild.severalGeneral", {{"count", Value::ofString(std::to_string(general.size()))}, {"model", model}})};
    std::vector<std::string> platforms;
    for (const auto* configuration : own) platforms.push_back(configuration->platform.value_or("null"));
    return {std::nullopt, message("fmuBuild.otherPlatforms", {{"model", model}, {"platforms", stringArray(platforms)}, {"tuple", Value::ofString(tuple)}})};
}

bool unsafeSourcePath(const std::string& path) {
    if (path.empty() || path.find('\\') != std::string::npos || path.find('\0') != std::string::npos || path.front() == '/') return true;
    if (path.size() >= 2 && std::isalpha(static_cast<unsigned char>(path[0])) && path[1] == ':') return true;
    std::size_t start = 0;
    for (;;) {
        const auto end = path.find('/', start);
        if (path.compare(start, end == std::string::npos ? std::string::npos : end - start, "..") == 0 && (end == std::string::npos ? path.size() - start : end - start) == 2) return true;
        if (end == std::string::npos) return false;
        start = end + 1;
    }
}

std::optional<Exporter> recogniseExporter(const Description& description, const std::vector<std::string>& names) {
    const auto* tool = description.info("generationTool");
    const std::string text = tool ? jsonText::stringOf(tool) : std::string();
    const auto has = [&](const std::string& name) { return std::find(names.begin(), names.end(), name) != names.end(); };
    if (text == "Konjugate" && (has("sources/konjugate/simulationModel.hpp") || has("sources/konjugate/modelExchangeModel.hpp"))) return Exporter{"konjugate", "Konjugate", "1"};
    static const std::regex openModelica(R"(OpenModelica\b.*?(\d+\.\d+(?:\.\d+)?))");
    std::smatch match;
    if (std::regex_search(text, match, openModelica)) {
        const auto starts = [&](const std::string& prefix) { return std::any_of(names.begin(), names.end(), [&](const std::string& name) { return name.rfind(prefix, 0) == 0; }); };
        if (starts("sources/simulation/") && starts("sources/util/")) return Exporter{"openModelica", "OpenModelica", match[1].str()};
    }
    return std::nullopt;
}

struct RecipeChoice {
    std::optional<Recipe> recipe;
    std::optional<Value> problem;
};

RecipeChoice exporterRecipe(const std::optional<Exporter>& exporter, const std::optional<std::string>& cmakeListsText, const std::string& platform) {
    if (!exporter) return {};
    if (exporter->id == "konjugate") {
        Recipe recipe;
        recipe.name = "Konjugate";
        recipe.version = 2;
        recipe.konjugate = true;
        const std::string contract = platform == "darwin" ? "-ffp-contract=on" : "-ffp-contract=off";
        recipe.compilerOptions = {{"clang", {"-O1", contract}}, {"gcc", {"-O1", contract}}, {"msvc", {"/O1"}}};
        return {recipe, std::nullopt};
    }
    if (exporter->id != "openModelica") return {};
    // String(version).split('.').map(Number): major 1 and minor 20 or later.
    std::vector<double> parts;
    {
        std::size_t start = 0;
        for (;;) {
            const auto end = exporter->version.find('.', start);
            const auto part = exporter->version.substr(start, end == std::string::npos ? std::string::npos : end - start);
            parts.push_back(part.empty() ? 0 : (std::all_of(part.begin(), part.end(), [](char c) { return c >= '0' && c <= '9'; }) ? std::strtod(part.c_str(), nullptr) : std::nan("")));
            if (end == std::string::npos) break;
            start = end + 1;
        }
    }
    const double major = parts.size() > 0 ? parts[0] : std::nan("");
    const double minor = parts.size() > 1 ? parts[1] : std::nan("");
    if (major != 1 || !(minor >= 20)) return {std::nullopt, message("fmuBuild.oldOpenModelica", {{"version", Value::ofString(exporter->version)}})};
    static const std::regex cvode(R"(set\s*\(\s*NEED_CVODE\s+ON\b)", std::regex::icase);
    if (cmakeListsText && std::regex_search(*cmakeListsText, cvode)) return {std::nullopt, message("fmuBuild.cvode")};
    const bool threads = platform != "win32";
    Recipe recipe;
    recipe.name = "OpenModelica";
    recipe.version = 1;
    recipe.openModelica = true;
    recipe.definitions = {"OMC_MINIMAL_RUNTIME=1", "OMC_FMI_RUNTIME=1", "CMINPACK_NO_DLL"};
    if (threads) recipe.definitions.emplace_back("OM_HAVE_PTHREADS");
    recipe.includeDirectories = {"sundials"};
    if (threads) recipe.libraries = {"pthread"};
    recipe.threads = threads;
    recipe.compiles = {R"(^(external_solvers|fmi-export|gc|meta|simulation|util)\/.+\.c$)", R"(^math-support\/pivot\.c$)", R"(^[^/]+\.c$)"};
    recipe.compilerFlavors = {"gcc", "clang"};
    recipe.leavesOut = {R"(^[^/]+_info\.c$)", R"(^simulation\/solver\/(sundials_error|sundials_util|cvode_solver)\.c$)"};
    return {recipe, std::nullopt};
}

bool recipeCompiles(const std::optional<Recipe>& recipe, const std::string& file) {
    if (!recipe || recipe->compiles.empty()) return true;
    const auto matches = [&](const std::vector<std::string>& sources) {
        return std::any_of(sources.begin(), sources.end(), [&](const std::string& source) { return std::regex_search(file, std::regex(source)); });
    };
    return matches(recipe->compiles) && !matches(recipe->leavesOut);
}

struct InterfaceToBuild {
    std::string fmuInterface;
    std::optional<std::string> modelIdentifier;
    std::optional<std::vector<std::string>> sourceFiles;
};

std::vector<InterfaceToBuild> interfacesToBuild(const Description& description, const std::string& fmuInterface) {
    std::vector<InterfaceToBuild> offered;
    if (description.coSimulation || !description.modelExchange) offered.push_back({"coSimulation", description.modelIdentifier, description.sourceFiles});
    if (description.modelExchange) {
        offered.push_back({"modelExchange", description.modelExchange->modelIdentifier ? description.modelExchange->modelIdentifier : std::optional<std::string>(description.modelIdentifier),
            description.modelExchange->sourceFiles});
    }
    std::size_t asked = offered.size();
    for (std::size_t index = 0; index < offered.size(); ++index) if (offered[index].fmuInterface == fmuInterface) { asked = index; break; }
    if (asked > 0 && asked < offered.size()) {
        std::vector<InterfaceToBuild> reordered{offered[asked]};
        for (std::size_t index = 0; index < offered.size(); ++index) if (index != asked) reordered.push_back(offered[index]);
        return reordered;
    }
    return offered;
}

void addProblem(std::vector<Value>& problems, Value problem) {
    const auto text = jsonText::stringify(problem);
    for (const auto& existing : problems) if (jsonText::stringify(existing) == text) return;
    problems.push_back(std::move(problem));
}

std::optional<BuildInformation> fmuBuildInformation(const Description& description, const std::vector<std::string>& names, const std::optional<std::string>& buildDescriptionXml,
                                                    const std::optional<std::string>& cmakeListsText, const std::string& tuple, const std::string& fmuInterface) {
    std::set<std::string> inSources;
    for (const auto& name : names) if (name.rfind("sources/", 0) == 0) inSources.insert(name.substr(8));
    const auto candidates = interfacesToBuild(description, fmuInterface);
    const bool anySourceFiles = std::any_of(candidates.begin(), candidates.end(), [](const InterfaceToBuild& entry) { return entry.sourceFiles && !entry.sourceFiles->empty(); });
    if (!buildDescriptionXml && !anySourceFiles) return std::nullopt;
    BuildInformation build;
    std::vector<Value> problems;
    auto chosen = candidates.front();
    std::optional<Configuration> configuration;
    build.from = "sourceFiles";
    if (buildDescriptionXml) {
        build.from = "buildDescription";
        try {
            const auto configurations = parseBuildDescription(*buildDescriptionXml);
            std::vector<ChosenConfiguration> tried;
            for (const auto& entry : candidates) tried.push_back(chooseBuildConfiguration(configurations, entry.modelIdentifier, tuple));
            std::size_t fitting = 0;
            for (std::size_t index = 0; index < tried.size(); ++index) if (tried[index].configuration) { fitting = index; break; }
            chosen = candidates[fitting];
            if (tried[fitting].problem) problems.push_back(*tried[fitting].problem);
            configuration = tried[fitting].configuration;
        } catch (const BuildDescriptionError& error) {
            problems.push_back(message("fmuBuild.unreadable", {{"reason", error.reason}}));
        }
    } else {
        for (const auto& entry : candidates) if (entry.sourceFiles && !entry.sourceFiles->empty()) { chosen = entry; break; }
        Configuration made;
        made.modelIdentifier = chosen.modelIdentifier;
        SourceFileSet set;
        set.language = "C";
        set.sourceFiles = *chosen.sourceFiles;
        made.sourceFileSets.push_back(std::move(set));
        configuration = std::move(made);
    }
    if (configuration) {
        for (const auto& library : configuration->libraries) {
            problems.push_back(message(library.external ? "fmuBuild.externalLibrary" : "fmuBuild.library", {{"name", optionalText(library.name)}}));
        }
        if (!std::any_of(configuration->sourceFileSets.begin(), configuration->sourceFileSets.end(), [](const SourceFileSet& set) { return !set.sourceFiles.empty(); })) {
            problems.push_back(message("fmuBuild.noSources"));
        }
        static const std::regex languagePattern(R"(^(C|C89|C90|C99|C11|C17|C18|C23|C\+\+|C\+\+(98|03|11|14|17|20|23))$)");
        for (const auto& set : configuration->sourceFileSets) {
            if (set.language && !std::regex_match(*set.language, languagePattern)) problems.push_back(message("fmuBuild.language", {{"language", Value::ofString(*set.language)}}));
            for (const auto& file : set.sourceFiles) {
                if (unsafeSourcePath(file)) problems.push_back(message("fmuBuild.unsafeFile", {{"file", Value::ofString(file)}}));
                else if (!inSources.contains(file)) problems.push_back(message("fmuBuild.missingFile", {{"file", Value::ofString(file)}}));
            }
            for (const auto& directory : set.includeDirectories) {
                if (unsafeSourcePath(directory)) problems.push_back(message("fmuBuild.unsafeInclude", {{"directory", Value::ofString(directory)}}));
            }
        }
    }
    std::set<std::string> languages;
    double count = 0;
    if (configuration) {
        for (const auto& set : configuration->sourceFileSets) {
            languages.insert(set.language && set.language->rfind("C++", 0) == 0 ? "C++" : "C");
            count += static_cast<double>(set.sourceFiles.size());
        }
    }
    build.exporter = recogniseExporter(description, names);
    const std::string platform = tuple.size() >= 8 && tuple.compare(tuple.size() - 8, 8, "-windows") == 0 ? "win32"
        : (tuple.size() >= 7 && tuple.compare(tuple.size() - 7, 7, "-darwin") == 0 ? "darwin" : "other");
    auto recipe = exporterRecipe(build.exporter, cmakeListsText, platform);
    if (recipe.problem) problems.push_back(*recipe.problem);
    build.fmuInterface = chosen.fmuInterface;
    build.modelIdentifier = chosen.modelIdentifier;
    build.platform = tuple;
    build.configuration = std::move(configuration);
    build.sourceFileCount = count;
    build.language = languages.size() == 1 ? *languages.begin() : "C and C++";
    build.recipe = recipe.recipe;
    for (auto& problem : problems) addProblem(build.problems, std::move(problem));
    return build;
}

// The names of an FMU's files under sources/, and what the build reads of them, from a folder or an archive.
struct SourcesSeen {
    std::vector<std::string> names;
    std::optional<std::string> buildDescription;
    std::optional<std::string> cmakeLists;
};

SourcesSeen sourcesOf(const FmuFiles& files) {
    SourcesSeen seen;
    if (files.entries) {
        for (const auto& entry : *files.entries) seen.names.push_back(entry.name);
    } else {
        const auto sources = files.root / "sources";
        std::error_code error;
        if (isDirectory(sources)) {
            for (std::filesystem::recursive_directory_iterator it(sources, error), end; !error && it != end; it.increment(error)) {
                if (it->is_regular_file(error)) seen.names.push_back("sources/" + genericUtf8(it->path().lexically_relative(sources)));
            }
        }
    }
    seen.buildDescription = files.read("sources/buildDescription.xml");
    seen.cmakeLists = files.read("sources/CMakeLists.txt");
    return seen;
}

std::optional<BuildInformation> buildInformationOf(const FmuFiles& files, const Description& description, const std::string& fmuInterface) {
    const auto seen = sourcesOf(files);
    return fmuBuildInformation(description, seen.names, seen.buildDescription, seen.cmakeLists, platformTuple(), fmuInterface);
}

// ---- Builds kept on this computer (src/fmuBuilds.mjs) ------------------------------------------------------------------------------

bool isSha256Text(const std::string& text) {
    return text.size() == 64 && std::all_of(text.begin(), text.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'); });
}

std::optional<Value> readJsonFile(const std::filesystem::path& path) {
    const auto text = readBytes(path);
    if (!text) return std::nullopt;
    try {
        return jsonText::parse(*text);
    } catch (const std::exception&) {
        return std::nullopt;
    }
}

struct Pointer {
    std::string key;
    bool preferred = false;
    std::map<std::string, std::string> byIdentifier;
};

std::optional<Pointer> readPointer(const std::filesystem::path& builds, const std::string& archiveSha256) {
    if (!isSha256Text(archiveSha256)) return std::nullopt;
    const auto pointer = readJsonFile(builds / "byArchive" / (archiveSha256 + ".json"));
    if (!pointer || !pointer->isObject()) return std::nullopt;
    const auto* key = pointer->member("key");
    if (!key || !key->isString() || !isSha256Text(key->text)) return std::nullopt;
    Pointer result;
    result.key = key->text;
    result.preferred = jsonText::truthy(pointer->member("preferred"));
    if (const auto* byIdentifier = pointer->member("byIdentifier"); byIdentifier && byIdentifier->isObject()) {
        for (const auto& [identifier, value] : byIdentifier->members) if (value.isString() && isSha256Text(value.text)) result.byIdentifier[identifier] = value.text;
    }
    return result;
}

struct KeptBuild {
    Value record;
    std::filesystem::path libraryPath;
    std::string library;
    bool preferred = false;
    bool inLibrary = false;
};

std::optional<KeptBuild> cachedBuild(const std::filesystem::path& builds, const std::string& key) {
    const auto folder = builds / key;
    const auto record = readJsonFile(folder / "build.json");
    if (!record || !record->isObject()) return std::nullopt;
    const auto* library = record->member("library");
    if (!isSha256Text(key) || !library || !library->isString() || !safeFileName(library->text)) return std::nullopt;
    const auto libraryName = library->text;
    auto bytes = readBytes(folder / pathOfUtf8(libraryName));
    if (!bytes || sha256Hex(*bytes) != jsonText::stringOf(record->member("librarySha256"))) return std::nullopt;
    return KeptBuild{*record, folder / pathOfUtf8(libraryName), std::move(*bytes)};
}

std::optional<KeptBuild> currentBuildFor(const std::filesystem::path& builds, const std::optional<std::string>& archiveSha256, bool preferredOnly,
                                         const std::optional<std::optional<std::string>>& modelIdentifier) {
    if (builds.empty() || !archiveSha256) return std::nullopt;
    const auto pointer = readPointer(builds, *archiveSha256);
    if (!pointer || (preferredOnly && !pointer->preferred)) return std::nullopt;
    std::string key = pointer->key;
    if (modelIdentifier) {
        const auto found = *modelIdentifier ? pointer->byIdentifier.find(**modelIdentifier) : pointer->byIdentifier.end();
        if (found != pointer->byIdentifier.end()) key = found->second;
    }
    auto cached = cachedBuild(builds, key);
    if (!cached || jsonText::stringOf(cached->record.member("tuple")) != platformTuple() || jsonText::stringOf(cached->record.member("archiveSha256")) != *archiveSha256) return std::nullopt;
    if (modelIdentifier) {
        const auto* recorded = cached->record.member("modelIdentifier");
        const bool same = *modelIdentifier ? (recorded && recorded->isString() && recorded->text == **modelIdentifier) : (!recorded);
        if (!same) return std::nullopt;
    }
    cached->preferred = pointer->preferred;
    return cached;
}

// The archive an FMU was installed from (its fmuMeta.json, or its archive.fmu for an older install).
std::optional<std::string> installedArchiveSha256(const std::filesystem::path& fmuRoot) {
    if (const auto meta = readJsonFile(fmuRoot / "fmuMeta.json"); meta && meta->isObject()) {
        if (const auto* sha = meta->member("archiveSha256"); jsonText::truthy(sha)) return jsonText::stringOf(sha);
    }
    if (const auto archive = readBytes(fmuRoot / "archive.fmu")) return sha256Hex(*archive);
    return std::nullopt;
}

KeptBuild withPlace(KeptBuild build, bool inLibrary) {
    build.inLibrary = inLibrary;
    return build;
}

std::filesystem::path cacheRoot(const FmuContext& context);

// A build of the archive kept on this computer: the app's, in the library, then the engine's own, in the cache.
std::optional<KeptBuild> keptBuildFor(const FmuContext& context, const std::optional<std::string>& archiveSha256, bool preferredOnly,
                                      const std::optional<std::optional<std::string>>& modelIdentifier) {
    if (!context.library.empty()) {
        if (auto build = currentBuildFor(context.library / "fmuBuilds", archiveSha256, preferredOnly, modelIdentifier)) return withPlace(std::move(*build), true);
    }
    if (auto build = currentBuildFor(cacheRoot(context) / "fmuBuilds", archiveSha256, preferredOnly, modelIdentifier)) {
        // Marked used, so pruning the cache keeps it (runFolders.hpp pruneCache); the library's are never written.
        markUsed(build->libraryPath.parent_path());
        return withPlace(std::move(*build), false);
    }
    return std::nullopt;
}

// ---- Refusals, with what the app needs to say them in the person's language -------------------------------------------------------

using Values = std::vector<std::pair<std::string, std::string>>;

// A refusal: `code` (fmuNotInstalled, ...), the English sentence for the command line, and the app's catalog key with its values.
[[noreturn]] void refuseFmu(const std::string& code, const std::string& messageKey, const std::string& english, const Values& values = {}) {
    MessageArguments arguments;
    arguments.text("messageKey", messageKey);
    for (const auto& [name, value] : values) arguments.text(name, value);
    refuse(code, english, std::move(arguments));
}

// ---- Keys and C++ text (src/fmiResolver.mjs) ------------------------------------------------------------------------------------------

bool asciiAlphanumeric(char character) {
    return (character >= 'a' && character <= 'z') || (character >= 'A' && character <= 'Z') || (character >= '0' && character <= '9');
}

std::string sanitizeToLowerCamelCase(const std::string& name) {
    std::vector<std::string> parts;
    std::string part;
    for (const char character : name) {
        if (asciiAlphanumeric(character)) part += character;
        else if (!part.empty()) { parts.push_back(part); part.clear(); }
    }
    if (!part.empty()) parts.push_back(part);
    std::string result;
    for (std::size_t index = 0; index < parts.size(); ++index) {
        auto piece = parts[index];
        piece[0] = static_cast<char>(index == 0 ? std::tolower(static_cast<unsigned char>(piece[0])) : std::toupper(static_cast<unsigned char>(piece[0])));
        result += piece;
    }
    if (result.empty() || !(result[0] >= 'a' && result[0] <= 'z')) result = "v" + result;
    return result;
}

// Variable names and their keys, in the order the variables come; each name and each key once (keyByVariableName refuses a repeat), looked
// up by hash: an FMU may list a hundred thousand variables.
struct KeyMap {
    std::vector<std::pair<std::string, std::string>> entries;
    std::unordered_map<std::string, std::size_t> byName, byKey;
    const std::string& get(const std::string& name) const {
        if (const auto found = byName.find(name); found != byName.end()) return entries[found->second].second;
        static const std::string none;
        return none;
    }
    bool hasKey(const std::string& key) const { return byKey.contains(key); }
    const std::string* nameWithKey(const std::string& key) const {
        const auto found = byKey.find(key);
        return found == byKey.end() ? nullptr : &entries[found->second].first;
    }
    void add(const std::string& name, const std::string& key) {
        byName.emplace(name, entries.size());
        byKey.emplace(key, entries.size());
        entries.emplace_back(name, key);
    }
};

KeyMap keyByVariableName(const std::vector<std::string>& names, bool output) {
    KeyMap keys;
    for (const auto& name : names) {
        const auto key = sanitizeToLowerCamelCase(name);
        // A name listed twice has its own key already, and is refused as a collision with itself, as the app's resolver refused it.
        if (const auto* existingName = keys.nameWithKey(key)) {
            refuseFmu("fmuKeyCollision", output ? "fmiResolver.keyCollisionOutput" : "fmiResolver.keyCollisionInput",
                std::string("FMU ") + (output ? "output" : "input/parameter") + " '" + name + "' and '" + *existingName + "' both sanitize to the binding key '" + key +
                    "' -- Konjugate cannot tell them apart.",
                {{"name", name}, {"other", *existingName}, {"key", key}});
        }
        keys.add(name, key);
    }
    return keys;
}

// JSON.stringify(text), then each `\u00XX` below U+00A0 and each raw U+007F..U+009F as a 3-digit octal escape, scanned left to right as the
// app's regular expression scans it.
std::string cppStringLiteral(const std::string& text) {
    const auto json = jsonText::quoted(text);
    std::string out;
    const auto hexDigit = [](char character) { return std::isxdigit(static_cast<unsigned char>(character)) != 0; };
    const auto octal = [](unsigned code) {
        char buffer[8];
        std::snprintf(buffer, sizeof buffer, "\\%03o", code);
        return std::string(buffer);
    };
    for (std::size_t at = 0; at < json.size();) {
        if (json[at] == '\\' && at + 5 < json.size() && json.compare(at + 1, 3, "u00") == 0 && hexDigit(json[at + 4]) && hexDigit(json[at + 5])) {
            const unsigned code = static_cast<unsigned>(std::stoul(json.substr(at + 4, 2), nullptr, 16));
            out += code < 0xa0 ? octal(code) : json.substr(at, 6);
            at += 6;
            continue;
        }
        const auto byte = static_cast<unsigned char>(json[at]);
        if (byte == 0x7f) { out += octal(0x7f); at += 1; continue; }
        if (byte == 0xc2 && at + 1 < json.size()) {
            const auto next = static_cast<unsigned char>(json[at + 1]);
            if (next >= 0x80 && next <= 0x9f) { out += octal(next); at += 2; continue; }
        }
        out += json[at];
        at += 1;
    }
    return out;
}

std::string cppDouble(double value) {
    const auto text = jsonText::numberText(value == 0 ? 0.0 : value);
    return text.find_first_of(".eE") == std::string::npos ? text + ".0" : text;
}

std::string numberText(double value) { return jsonText::numberText(value); }

const char* cppValueType(const std::string& type) {
    static const std::map<std::string, const char*> types{{"Real", "float64"}, {"Integer", "int32"}, {"Boolean", "boolean"}, {"Enumeration", "enumeration"},
        {"Float64", "float64"}, {"Float32", "float32"}, {"Int8", "int8"}, {"UInt8", "uint8"}, {"Int16", "int16"}, {"UInt16", "uint16"}, {"Int32", "int32"},
        {"UInt32", "uint32"}, {"Int64", "int64"}, {"UInt64", "uint64"}};
    const auto found = types.find(type);
    return found == types.end() ? "float64" : found->second;
}

std::string variableRole(const Variable& variable) {
    if (variable.causality == "output") return "output";
    if (variable.causality == "input") return "input";
    return variable.variability == "tunable" ? "tunableParameter" : "fixedParameter";
}

struct Transform {
    bool linear = true;
    double factor = 1;
    double offset = 0;
    std::vector<std::pair<double, double>> map;
};

std::optional<Transform> validateBindingTransform(const Value* transform, const Variable& variable, const std::string& modelName) {
    if (!transform || transform->kind == Value::Kind::null) return std::nullopt;
    const auto fail = [&](const std::string& detail) {
        refuseFmu("fmuTransformInvalid", "fmiResolver.transformInvalid", "FMU " + modelName + "'s input '" + variable.name + "' has a binding transform that cannot be used: " + detail + ".",
            {{"name", modelName}, {"variable", variable.name}, {"detail", detail}});
    };
    if (!transform->isObject()) fail("not an object");
    if (const auto* map = transform->member("map")) {
        if (!map->isArray() || map->items.empty()) fail("map must be a non-empty array");
        Transform result;
        result.linear = false;
        for (const auto& entry : map->items) {
            if (!entry.isArray() || entry.items.size() != 2 || !entry.items[0].isNumber() || !std::isfinite(entry.items[0].number) || !entry.items[1].isNumber() ||
                !std::isfinite(entry.items[1].number)) {
                fail("map entries must be pairs of finite numbers");
            }
            result.map.emplace_back(entry.items[0].number, entry.items[1].number);
        }
        return result;
    }
    const auto* factor = transform->member("factor");
    const auto* offset = transform->member("offset");
    if (!factor && !offset) fail("expected factor/offset or map");
    if (factor && (!factor->isNumber() || !std::isfinite(factor->number))) fail("factor must be a finite number");
    if (offset && (!offset->isNumber() || !std::isfinite(offset->number))) fail("offset must be a finite number");
    Transform result;
    result.factor = factor ? factor->number : 1;
    result.offset = offset ? offset->number : 0;
    if (result.factor == 1 && result.offset == 0) return std::nullopt;
    return result;
}

std::string joined(const std::vector<std::string>& lines, const std::string& separator) {
    std::string out;
    for (std::size_t index = 0; index < lines.size(); ++index) out += (index ? separator : "") + lines[index];
    return out;
}

std::string generateTransformWrapper(const std::string& innerExpression, const std::vector<const Variable*>& boundInputs, const std::vector<std::optional<Transform>>& boundTransforms,
                                     const std::string& modelName, bool withEvents) {
    std::vector<std::string> cases;
    for (std::size_t port = 0; port < boundInputs.size(); ++port) {
        const auto& transform = boundTransforms[port];
        if (!transform) continue;
        const auto& variable = *boundInputs[port];
        const auto portText = std::to_string(port);
        if (transform->linear) {
            const auto expression = transform->factor == 1 ? "raw + (" + cppDouble(transform->offset) + ")"
                : transform->offset == 0 ? "(" + cppDouble(transform->factor) + ") * raw"
                : "(" + cppDouble(transform->factor) + ") * raw + (" + cppDouble(transform->offset) + ")";
            cases.push_back("            { const double raw = values_[" + portText + "]; values_[" + portText + "] = " + expression + "; }");
        } else {
            std::vector<std::string> branches;
            for (std::size_t index = 0; index < transform->map.size(); ++index) {
                branches.push_back(std::string("                ") + (index == 0 ? "if" : "else if") + " (rounded == " + cppDouble(transform->map[index].first) + ") values_[" + portText +
                    "] = " + cppDouble(transform->map[index].second) + ";");
            }
            const auto message = cppStringLiteral("No mapping entry for value ");
            const auto tail = cppStringLiteral(" on input '" + variable.name + "' of FMU '" + modelName + "'.");
            cases.push_back("            {\n                const double raw = values_[" + portText + "];\n                const double rounded = std::floor(raw + 0.5);\n" + joined(branches, "\n") +
                "\n                else throw std::runtime_error(" + message + " + konjugate::fmi::numberText(raw) + " + tail + ");\n            }");
        }
    }
    const std::string bases = withEvents ? "public konjugate::sdk::v1::NodeProvider, public konjugate::sdk::v1::NodeWithEvents" : "public konjugate::sdk::v1::NodeProvider";
    std::vector<std::string> scaleLines;
    for (std::size_t port = 0; port < boundInputs.size(); ++port) {
        const auto& transform = boundTransforms[port];
        if (!transform) continue;
        const auto scale = transform->linear ? cppDouble(transform->factor) : std::string("0.0");
        scaleLines.push_back("                for (std::size_t row = 0; row < rows; ++row) entries[row * columns + " + std::to_string(port) + "] *= " + scale + ";");
    }
    const std::string forwardEvents = withEvents ? std::string(R"(
        konjugate::sdk::v1::AcceptedStepOutcome acceptedStep(const konjugate::sdk::v1::EvaluationContext& context) override {
            return events().acceptedStep(transformed(context));
        }
        std::size_t eventIndicatorCount() const override { return events().eventIndicatorCount(); }
        void eventIndicators(const konjugate::sdk::v1::EvaluationContext& context, double* values) override {
            events().eventIndicators(transformed(context), values);
        }
        konjugate::sdk::v1::EventUpdateOutcome eventUpdate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::EventUpdateKind kind,
                                                           konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return events().eventUpdate(transformed(context), kind, outputs);
        }
        bool nextEventTime(double& time) const override { return events().nextEventTime(time); }
        bool stepEventPending() const override { return events().stepEventPending(); }
        konjugate::sdk::v1::EventUpdateOutcome substepEnd(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return events().substepEnd(transformed(context), outputs);
        }
        bool providesJacobian() const override { return events().providesJacobian(); }
        void jacobian(const konjugate::sdk::v1::EvaluationContext& context, double* entries) override {
            events().jacobian(transformed(context), entries);
            const auto description = inner_->describe();
            const std::size_t rows = description.outputs.size();
            const std::size_t columns = description.inputs.size();
            static_cast<void>(rows);
            static_cast<void>(columns);
)") + joined(scaleLines, "\n") + R"(
        }
        bool stateNominals(double* values) override { return events().stateNominals(values); }
        konjugate::sdk::v1::NodeWithEvents& events() const { return dynamic_cast<konjugate::sdk::v1::NodeWithEvents&>(*inner_); })" : std::string();
    return "    class TransformedFmuProvider final : " + bases + R"( {
    public:
        explicit TransformedFmuProvider(std::unique_ptr<konjugate::sdk::v1::NodeProvider> inner) : inner_(std::move(inner)) {
            const auto description = inner_->describe();
            keys_.reserve(description.inputs.size());
            for (const auto& input : description.inputs) keys_.push_back(input.key);
            keyViews_.reserve(keys_.size());
            for (const auto& key : keys_) keyViews_.emplace_back(key);
        }
        konjugate::sdk::v1::NodeProviderDescription describe() const override { return inner_->describe(); }
        void initialize(const konjugate::sdk::v1::InitializationContext& context) override { inner_->initialize(context); }
        void evaluate(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            inner_->evaluate(transformed(context), outputs);
        }
        bool initialOutputs(const konjugate::sdk::v1::EvaluationContext& context, konjugate::sdk::v1::NodeOutputCollector& outputs) override {
            return inner_->initialOutputs(transformed(context), outputs);
        }
        std::vector<std::byte> checkpoint() const override { return inner_->checkpoint(); }
        void restore(std::span<const std::byte> payload) override { inner_->restore(payload); }
        void shutdown() noexcept override { inner_->shutdown(); })" + forwardEvents + R"(
    private:
        konjugate::sdk::v1::EvaluationContext transformed(const konjugate::sdk::v1::EvaluationContext& context) const {
            values_.resize(context.inputs.size());
            for (std::size_t index = 0; index < context.inputs.size(); ++index) values_[index] = context.inputs.at(index);
)" + joined(cases, "\n") + R"(
            return {context.simulationTime, context.stepSize, konjugate::sdk::v1::InputView(values_, keyViews_)};
        }
        std::unique_ptr<konjugate::sdk::v1::NodeProvider> inner_;
        std::vector<std::string> keys_;
        std::vector<std::string_view> keyViews_;
        mutable std::vector<double> values_;
    };
    return std::make_unique<TransformedFmuProvider>()" + innerExpression + ");";
}

bool savesState(const Description& description) { return description.canGetAndSetFMUState && description.coSimulation && description.coSimulation->canSerializeFMUState; }
bool savesModelExchangeState(const Description& description) {
    return description.modelExchange && description.modelExchange->canGetAndSetFMUState && description.modelExchange->canSerializeFMUState;
}

std::string capitalized(const std::string& key) {
    if (key.empty()) return key;
    auto out = key;
    out[0] = static_cast<char>(std::toupper(static_cast<unsigned char>(out[0])));
    return out;
}
std::string stateInputKey(const std::string& key) { return "state" + capitalized(key); }
std::string rateKey(const std::string& key) { return "rate" + capitalized(key); }

// The FMU's continuous states with their keys, refused when two meet.
std::vector<ContinuousState> continuousStateKeys(const Description& description) {
    if (!description.modelExchange) return {};
    auto states = description.modelExchange->continuousStates;
    std::vector<std::string> names;
    for (const auto& state : states) names.push_back(state.name);
    const auto keys = keyByVariableName(names, false);
    for (auto& state : states) state.key = keys.get(state.name);
    return states;
}

bool discreteVariable(const Variable& variable) {
    const bool real = variable.type == "Real" || variable.type == "Float64" || variable.type == "Float32";
    return !real || (variable.variability != "continuous" && variable.causality == "input");
}

struct TableRow {
    const Variable* entry;
    std::string key;
    bool given = false;
};

std::string variableRow(const TableRow& row) {
    return "{" + cppStringLiteral(row.key) + ", " + cppStringLiteral(row.entry->name) + ", " + numberText(row.entry->valueReference) + "u, ValueType::" + cppValueType(row.entry->type) +
        ", Role::" + variableRole(*row.entry) + (row.given ? ", true" : "") + "}";
}

struct GlueInputs {
    const Description* description = nullptr;
    std::string binaryPath;
    std::string binaryRelativePath;
    std::string resources;
    std::string guid;
    std::string version;
    std::string contentHash;
    const KeyMap* inputKeys = nullptr;
    const KeyMap* outputKeys = nullptr;
    std::vector<const Variable*> boundInputs;
    std::vector<std::optional<Transform>> boundTransforms;
    std::vector<const Variable*> givenVariables;
};

std::string generateGlue(const GlueInputs& in) {
    const auto& description = *in.description;
    std::vector<std::string> rows;
    for (const auto* entry : in.boundInputs) rows.push_back("        " + variableRow({entry, in.inputKeys->get(entry->name)}));
    for (const auto* entry : in.givenVariables) rows.push_back("        " + variableRow({entry, in.inputKeys->get(entry->name), true}));
    for (const auto& entry : description.variables) {
        if (entry.causality == "output") rows.push_back("        " + variableRow({&entry, in.outputKeys->get(entry.name)}));
    }
    const std::string inner = std::string("konjugate::fmi::") + (description.fmi3() ? "makeImportedFmu3" : "makeImportedFmu2") + "({\n        " + cppStringLiteral("fmi." + in.guid) + ", " +
        cppStringLiteral(description.modelName) + ", " + cppStringLiteral(in.guid) + ",\n        " + cppStringLiteral(in.binaryPath) + ",\n        " + cppStringLiteral(in.resources) +
        ",\n        {\n" + joined(rows, ",\n") + "\n        }" + (savesState(description) ? "" : ",\n        false") + "\n    })";
    const bool hasTransform = std::any_of(in.boundTransforms.begin(), in.boundTransforms.end(), [](const auto& transform) { return transform.has_value(); });
    const auto body = hasTransform ? generateTransformWrapper(inner, in.boundInputs, in.boundTransforms, description.modelName, false) : "    return " + inner + ";";
    return "// Generated by src/fmiResolver.mjs for the imported FMU " + cppStringLiteral(description.modelName) + "\n// (guid " + cppStringLiteral(in.guid) + ", version " +
        cppStringLiteral(in.version) + ", FMI " + description.fmiVersion + ", Co-Simulation),\n// running " + cppStringLiteral(in.binaryRelativePath) + ".\n// Content hash " +
        cppStringLiteral(in.contentHash) + R"( -- embedded only so replacing the installed FMU's
// binary in place invalidates Konjugate's build cache instead of silently reusing a stale
// compiled artifact (see buildCppProvider's caching in engine/src/providerRuntime.cpp).
// Every declared output is marked setsValue in the resolved implementation's outputs[] (see
// resolveFmiSource below), so the value the driver reports is read by the engine as the state's
// algebraic value, not a derivative -- see this file's header comment.
#include <konjugate/fmiImportedNode.hpp>)" + (hasTransform ? "\n#include <cmath>" : "") + R"(

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() {
    using konjugate::fmi::Role;
    using konjugate::fmi::ValueType;
)" + body + "\n}\n";
}

std::string generateModelExchangeGlue(const GlueInputs& in, const std::vector<const Variable*>& stageOutputs, const std::vector<ContinuousState>& states,
                                      const std::vector<std::optional<std::vector<std::string>>>& stageDependencies) {
    const auto& description = *in.description;
    const auto& modelExchange = *description.modelExchange;
    std::vector<TableRow> table;
    for (const auto* entry : in.boundInputs) table.push_back({entry, in.inputKeys->get(entry->name)});
    for (const auto* entry : in.givenVariables) table.push_back({entry, in.inputKeys->get(entry->name), true});
    for (const auto* entry : stageOutputs) table.push_back({entry, in.outputKeys->get(entry->name)});
    std::vector<std::string> rows;
    for (const auto& row : table) rows.push_back("        " + variableRow(row));
    std::vector<std::string> stateRows;
    for (const auto& state : states) {
        stateRows.push_back("        {" + cppStringLiteral(stateInputKey(state.key)) + ", " + cppStringLiteral(rateKey(state.key)) + ", " + cppStringLiteral(state.name) + ", " +
            numberText(state.valueReference) + "u, " + numberText(state.derivativeValueReference) + "u}");
    }
    std::vector<std::string> discrete;
    for (const auto& row : table) discrete.emplace_back(row.entry->causality != "output" && discreteVariable(*row.entry) ? "1" : "0");
    std::vector<std::string> knownNames;
    for (const auto& row : table) if (row.entry->causality != "output") knownNames.push_back(row.entry->name);
    for (const auto& state : states) knownNames.push_back(state.name);
    std::vector<std::optional<std::vector<std::string>>> unknownDependencies;
    for (const auto& state : states) unknownDependencies.push_back(state.dependencies);
    for (const auto& dependencies : stageDependencies) unknownDependencies.push_back(dependencies);
    std::string derivativeFields;
    if (modelExchange.providesDirectionalDerivatives) {
        std::vector<std::string> lists;
        std::vector<std::string> everything;
        for (const auto& declared : unknownDependencies) {
            std::vector<std::string> positions;
            if (declared) {
                for (const auto& name : *declared) {
                    const auto found = std::find(knownNames.begin(), knownNames.end(), name);
                    if (found != knownNames.end()) positions.push_back(std::to_string(found - knownNames.begin()) + "u");
                }
            }
            lists.push_back("{" + joined(positions, ", ") + "}");
            everything.emplace_back(declared ? "0" : "1");
        }
        derivativeFields = ", " + numberText(modelExchange.numberOfEventIndicators) + "u, true,\n        {" + joined(lists, ", ") + "},\n        {" + joined(everything, ", ") + "}";
    } else if (modelExchange.numberOfEventIndicators > 0) {
        derivativeFields = ", " + numberText(modelExchange.numberOfEventIndicators) + "u";
    }
    const std::string inner = std::string("konjugate::fmi::") + (description.fmi3() ? "makeImportedModelExchange3" : "makeImportedModelExchange2") + "({\n        " +
        cppStringLiteral("fmi." + in.guid + ".modelExchange") + ", " + cppStringLiteral(description.modelName) + ", " + cppStringLiteral(in.guid) + ",\n        " +
        cppStringLiteral(in.binaryPath) + ",\n        " + cppStringLiteral(in.resources) + ",\n        {\n" + joined(rows, ",\n") + "\n        },\n        {\n" + joined(stateRows, ",\n") +
        "\n        },\n        {" + joined(discrete, ", ") + "},\n        " + (savesModelExchangeState(description) ? "true" : "false") + ", " +
        (modelExchange.needsCompletedIntegratorStep ? "true" : "false") + derivativeFields + "\n    })";
    const bool hasTransform = std::any_of(in.boundTransforms.begin(), in.boundTransforms.end(), [](const auto& transform) { return transform.has_value(); });
    const auto body = hasTransform ? generateTransformWrapper(inner, in.boundInputs, in.boundTransforms, description.modelName, true) : "    return " + inner + ";";
    return "// Generated by src/fmiResolver.mjs for the imported FMU " + cppStringLiteral(description.modelName) + "\n// (guid " + cppStringLiteral(in.guid) + ", version " +
        cppStringLiteral(in.version) + ", FMI " + description.fmiVersion + ", Model Exchange),\n// running " + cppStringLiteral(in.binaryRelativePath) + ".\n// Content hash " +
        cppStringLiteral(in.contentHash) + R"( -- embedded so replacing the installed FMU's binary in place builds this again.
// A node with events (konjugate::sdk::v1::NodeWithEvents): each continuous state's derivative is the whole rate of its Rate state,
// and each output that is not a state is worked out at every stage (stageValue in the resolved implementation's outputs[]).
#include <konjugate/fmiModelExchangeNode.hpp>)" + (hasTransform ? "\n#include <cmath>" : "") + R"(

std::unique_ptr<konjugate::sdk::v1::NodeProvider> createNodeProvider() {
    using konjugate::fmi::Role;
    using konjugate::fmi::ValueType;
)" + body + "\n}\n";
}

// ---- Where a node's FMU is ------------------------------------------------------------------------------------------------------

struct Located {
    std::filesystem::path root;       // the FMU's folder: installed in the library, or unpacked in the cache
    bool kept = false;                // a kept FMU, unpacked from the project
    std::optional<std::string> archiveSha256;
    bool archiveKnown = false;        // archiveSha256 read (a linked FMU's is read when a build is looked for)
};

const std::optional<std::string>& archiveOf(Located& located) {
    if (!located.archiveKnown) {
        located.archiveSha256 = installedArchiveSha256(located.root);
        located.archiveKnown = true;
    }
    return located.archiveSha256;
}

// A path the generated source names: relative to the library (the driver makes it absolute from KONJUGATE_FMU_DIRECTORY, so the source is the
// same in every profile, as the app wrote it), or absolute for one outside it (a kept FMU unpacked in the cache, a build in the cache).
std::string programPath(const FmuContext& context, const std::filesystem::path& path) {
    const auto absolute = normalAbsolute(path);
    if (!context.library.empty() && strictlyInside(absolute, normalAbsolute(context.library))) return genericUtf8(absolute.lexically_relative(normalAbsolute(context.library)));
    return genericUtf8(absolute);
}

std::string resourceLocation(const FmuContext& context, const Located& located, const std::string& fmiVersion) {
    const auto directory = located.root / "resources";
    if (fmiVersion.rfind("3.", 0) != 0) return programPath(context, directory);
    return isDirectory(directory) ? programPath(context, directory) : std::string();
}

bool isVersionText(const std::string& text) {
    static const std::regex pattern(R"(^[0-9A-Za-z][0-9A-Za-z.+-]*$)");
    return std::regex_match(text, pattern);
}

std::optional<std::filesystem::path> builtHere(const FmuContext& context, Located& located, const Description& description, const std::string& fmuInterface);

// ---- Resolving one node (src/fmiResolver.mjs, resolveFmiSource and resolveModelExchange) --------------------------------------------

Value resolveModelExchange(const Value& implementation, const Description& description, const FmuContext& context, const Located& located, const std::string& guid,
                           const std::string& version, const std::string& contentHash, const std::string& binaryPath, const std::string& binaryRelativePath,
                           const KeyMap& inputKeys, const KeyMap& outputKeys, const std::vector<const Variable*>& outputVariables, const Value& outputs,
                           const std::vector<const Variable*>& boundInputs, const std::vector<std::optional<Transform>>& boundTransforms,
                           const std::vector<const Variable*>& givenVariables, Value engineBindings) {
    const auto states = continuousStateKeys(description);
    std::vector<std::pair<Value, const Value*>> fileStates; // by key (later entries win), as a Map
    const auto fileStateOf = [&](const std::string& key) -> const Value* {
        const Value* found = nullptr;
        for (const auto& [entryKey, entry] : fileStates) if (entryKey.isString() && entryKey.text == key) found = entry;
        return found;
    };
    if (const auto* given = implementation.member("states"); given && given->isArray()) {
        for (const auto& entry : given->items) {
            const auto* key = entry.isObject() ? entry.member("key") : nullptr;
            fileStates.emplace_back(key ? *key : Value(), &entry);
        }
    }
    std::set<std::string> programKeys;
    for (const auto& [name, key] : inputKeys.entries) programKeys.insert(key);
    for (const auto& [name, key] : outputKeys.entries) programKeys.insert(key);
    for (const auto& state : states) {
        const auto* entry = fileStateOf(state.key);
        const auto* stateId = entry && entry->isObject() ? entry->member("stateId") : nullptr;
        if (!stateId || stateId->kind == Value::Kind::null) {
            refuseFmu("fmuStateMissing", "fmiResolver.stateMissing", "FMU " + description.modelName + "'s continuous state '" + state.name + "' has no state of its node (key '" + state.key +
                "'): choose the FMU again on the node's card in the app to make one.", {{"name", description.modelName}, {"variable", state.name}, {"key", state.key}});
        }
        for (const auto& key : {stateInputKey(state.key), rateKey(state.key)}) {
            if (programKeys.contains(key)) {
                refuseFmu("fmuKeyCollision", "fmiResolver.keyCollisionInput", "FMU input/parameter '" + state.name + "' and '" + key + "' both sanitize to the binding key '" + key +
                    "' -- Konjugate cannot tell them apart.", {{"name", state.name}, {"other", key}, {"key", key}});
            }
        }
    }
    const auto stateIdOfState = [&](const ContinuousState& state) { return *fileStateOf(state.key)->member("stateId"); };
    std::vector<std::string> inputNames; // a Set, in order
    for (const auto* variable : boundInputs) {
        if (variable->causality == "input" && std::find(inputNames.begin(), inputNames.end(), variable->name) == inputNames.end()) inputNames.push_back(variable->name);
    }
    const auto isInputName = [&](const std::string& name) { return std::find(inputNames.begin(), inputNames.end(), name) != inputNames.end(); };
    const auto declaredKeys = [&](const std::vector<std::string>& declared) {
        auto keys = Value::array();
        for (const auto& name : declared) if (isInputName(name)) keys.items.push_back(Value::ofString(inputKeys.get(name)));
        for (const auto& state : states) {
            if (std::find(declared.begin(), declared.end(), state.name) != declared.end()) keys.items.push_back(Value::ofString(stateInputKey(state.key)));
        }
        return keys;
    };
    auto engineOutputs = Value::array();
    for (const auto& state : states) {
        auto output = Value::object();
        output.set("key", Value::ofString(rateKey(state.key)));
        output.set("stateId", stateIdOfState(state));
        if (state.dependencies) output.set("dependsOn", declaredKeys(*state.dependencies));
        engineOutputs.items.push_back(std::move(output));
    }
    std::vector<const Variable*> stageOutputs;
    std::vector<std::optional<std::vector<std::string>>> stageDependencies;
    if (outputs.isArray()) {
        for (const auto& output : outputs.items) {
            const auto* outputKey = output.isObject() ? output.member("key") : nullptr;
            const Variable* variable = nullptr;
            for (const auto* entry : outputVariables) {
                if (outputKey && outputKey->isString() && outputKeys.get(entry->name) == outputKey->text) { variable = entry; break; }
            }
            if (!variable) continue;
            const auto* outputStateId = output.member("stateId");
            bool isState = false;
            for (const auto& state : states) {
                if (state.valueReference == variable->valueReference) {
                    const auto stateId = stateIdOfState(state);
                    isState = jsonText::strictlyEqual(&stateId, outputStateId);
                }
            }
            if (isState) continue;
            std::optional<std::vector<std::string>> declared;
            if (const auto found = description.modelExchange->outputDependencies.find(variable->name); found != description.modelExchange->outputDependencies.end()) declared = found->second;
            auto dependsOn = Value::array();
            if (!declared) {
                for (const auto& name : inputNames) dependsOn.items.push_back(Value::ofString(inputKeys.get(name)));
            } else {
                for (const auto& name : *declared) if (isInputName(name)) dependsOn.items.push_back(Value::ofString(inputKeys.get(name)));
            }
            for (const auto& state : states) {
                if (!declared || std::find(declared->begin(), declared->end(), state.name) != declared->end()) dependsOn.items.push_back(Value::ofString(stateInputKey(state.key)));
            }
            stageOutputs.push_back(variable);
            stageDependencies.push_back(declared);
            auto engineOutput = Value::object();
            engineOutput.set("key", outputKey ? *outputKey : Value());
            if (outputStateId) engineOutput.set("stateId", *outputStateId);
            engineOutput.set("stageValue", Value::ofBoolean(true));
            engineOutput.set("dependsOn", std::move(dependsOn));
            if (variable->variability == "discrete") engineOutput.set("discrete", Value::ofBoolean(true));
            engineOutputs.items.push_back(std::move(engineOutput));
        }
    }
    GlueInputs glue;
    glue.description = &description;
    glue.binaryPath = binaryPath;
    glue.binaryRelativePath = binaryRelativePath;
    glue.resources = resourceLocation(context, located, description.fmiVersion);
    glue.guid = guid;
    glue.version = version;
    glue.contentHash = contentHash;
    glue.inputKeys = &inputKeys;
    glue.outputKeys = &outputKeys;
    glue.boundInputs = boundInputs;
    glue.boundTransforms = boundTransforms;
    glue.givenVariables = givenVariables;
    const auto source = generateModelExchangeGlue(glue, stageOutputs, states, stageDependencies);
    auto resolved = implementation;
    resolved.erase("states");
    resolved.erase("interface");
    resolved.set("kind", Value::ofString("cpp"));
    resolved.set("providerApiVersion", Value::ofNumber(1));
    resolved.set("withEvents", Value::ofBoolean(true));
    resolved.set("source", Value::ofString(source));
    for (const auto& state : states) {
        auto binding = Value::object();
        binding.set("key", Value::ofString(stateInputKey(state.key)));
        binding.set("kind", Value::ofString("state"));
        binding.set("stateId", stateIdOfState(state));
        engineBindings.items.push_back(std::move(binding));
    }
    resolved.set("bindings", std::move(engineBindings));
    resolved.set("outputs", std::move(engineOutputs));
    return resolved;
}

std::string quotedValue(const Value* value) { return value ? jsonText::stringify(*value) : std::string("undefined"); }

Value resolveFmiSource(const Value& implementation, const Description& description, Located& located, const FmuContext& context) {
    const auto guid = jsonText::stringOf(implementation.member("fmuId"));
    const auto version = jsonText::stringOf(implementation.member("fmuVersion"));
    const auto* requested = implementation.member("interface");
    const std::string requestedInterface = requested && requested->isString() ? requested->text : std::string();
    if (requestedInterface == "modelExchange" && !description.modelExchange) {
        refuseFmu("fmuNoModelExchange", "fmiResolver.noModelExchange", "FMU " + description.modelName + " does not offer Model Exchange, which its node asks for: set the node's "
            "interface to Co-Simulation (\"interface\": \"coSimulation\", or choose it on its card in the app).", {{"name", description.modelName}});
    }
    const auto fmuInterface = chosenFmuInterface(description, requestedInterface);
    const bool modelExchange = fmuInterface == "modelExchange";
    if (modelExchange ? description.modelExchange->needsExecutionTool : (description.coSimulation && description.coSimulation->needsExecutionTool)) {
        refuseFmu("fmuNeedsTool", "fmiResolver.needsTool", "FMU " + description.modelName + " needs the tool it was exported from installed and running beside it (needsExecutionTool), "
            "which Konjugate cannot start; export it from that tool as a standalone FMU.", {{"name", description.modelName}});
    }
    FmuFiles files{located.root};
    auto chosen = chooseFmuBinary(description, files, interfaceModelIdentifier(description, fmuInterface));
    std::filesystem::path platformBinaryPath = chosen.found ? located.root / pathOfUtf8(chosen.relativePath) : std::filesystem::path();
    const auto buildInformation = buildInformationOf(files, description, fmuInterface);
    const std::optional<std::string> builtAs = buildInformation && buildInformation->modelIdentifier ? buildInformation->modelIdentifier : interfaceModelIdentifier(description, fmuInterface);
    std::string relativePath = chosen.relativePath;
    std::string bytes = chosen.bytes;
    std::optional<KeptBuild> preferred;
    if (chosen.found) preferred = keptBuildFor(context, archiveOf(located), true, std::optional<std::optional<std::string>>(builtAs));
    if (preferred) {
        relativePath = "fmuBuilds/" + jsonText::stringOf(preferred->record.member("key")) + "/" + jsonText::stringOf(preferred->record.member("library"));
        bytes = preferred->library;
        platformBinaryPath = preferred->libraryPath;
    } else if (!chosen.found) {
        auto built = keptBuildFor(context, archiveOf(located), false, std::optional<std::optional<std::string>>(builtAs));
        if (!built && buildInformation && context.buildFmus) {
            builtHere(context, located, description, fmuInterface);
            built = keptBuildFor(context, archiveOf(located), false, std::optional<std::optional<std::string>>(builtAs));
        }
        if (built) {
            relativePath = "fmuBuilds/" + jsonText::stringOf(built->record.member("key")) + "/" + jsonText::stringOf(built->record.member("library"));
            bytes = built->library;
            platformBinaryPath = built->libraryPath;
        } else if (buildInformation) {
            refuseFmu("fmuNeedsBuild", "fmiResolver.needsBuild", "FMU " + description.modelName + " needs to be built from its sources on this computer: " + englishOf(chosen.problem) +
                ". Run again with --build-fmus to build it (its own C sources are compiled and then run), or build it on its card in the app.",
                {{"name", description.modelName}, {"problemJson", jsonText::stringify(chosen.problem)}});
        } else {
            refuseFmu("fmuPlatformMissing", "fmiResolver.platformMissing", "FMU " + description.modelName + " (" + guid + ") cannot run here: " + englishOf(chosen.problem) +
                ", and it carries no sources to build. Use an FMU with a binary for this platform (the app's code export can merge platform FMUs into one).",
                {{"name", description.modelName}, {"guid", guid}, {"problemJson", jsonText::stringify(chosen.problem)}});
        }
    }
    const auto contentHash = sha256Hex(bytes);

    std::vector<const Variable*> inputVariables;
    std::vector<const Variable*> outputVariables;
    std::vector<std::string> inputNames;
    std::vector<std::string> outputNames;
    for (const auto& variable : description.variables) {
        if (variable.causality == "input" || variable.causality == "parameter") { inputVariables.push_back(&variable); inputNames.push_back(variable.name); }
        else if (variable.causality == "output") { outputVariables.push_back(&variable); outputNames.push_back(variable.name); }
    }
    const auto inputKeys = keyByVariableName(inputNames, false);
    const auto outputKeys = keyByVariableName(outputNames, true);

    static const Value emptyArray = Value::array();
    const auto* bindingsGiven = implementation.member("bindings");
    const Value& bindings = bindingsGiven && bindingsGiven->isArray() ? *bindingsGiven : emptyArray;
    std::vector<std::pair<std::string, const Value*>> bindingByKey;
    for (const auto& binding : bindings.items) {
        const auto* key = binding.isObject() ? binding.member("key") : nullptr;
        const auto keyText = jsonText::stringOf(key);
        if (!key || !key->isString() || !inputKeys.hasKey(key->text)) {
            refuseFmu("fmuBindingUnknown", "fmiResolver.bindingUnknown", "Binding key '" + keyText + "' does not name an input or parameter of FMU " + guid + ".", {{"key", keyText}, {"guid", guid}});
        }
        for (const auto& [existing, unused] : bindingByKey) {
            if (existing == key->text) refuseFmu("fmuBindingDuplicate", "fmiResolver.bindingTwice", "FMU " + guid + "'s binding key '" + keyText + "' is bound twice.", {{"key", keyText}, {"guid", guid}});
        }
        bindingByKey.emplace_back(key->text, &binding);
    }
    const auto bindingFor = [&](const std::string& key) -> const Value* {
        for (const auto& [existing, binding] : bindingByKey) if (existing == key) return binding;
        return nullptr;
    };
    std::vector<const Variable*> boundInputs;
    std::vector<std::optional<Transform>> boundTransforms;
    std::vector<const Variable*> givenVariables;
    for (const auto* variable : inputVariables) {
        const auto* binding = bindingFor(inputKeys.get(variable->name));
        const auto* kind = binding ? binding->member("kind") : nullptr;
        if (kind && kind->isString() && kind->text == "value") {
            const auto* value = binding->member("value");
            if (!value || !value->isNumber() || !std::isfinite(value->number)) {
                refuseFmu("fmuValueInvalid", "fmiResolver.valueNotNumber", "FMU " + description.modelName + "'s " + (variable->causality == "parameter" ? "parameter" : "input") + " '" +
                    variable->name + "' is given " + quotedValue(value) + ", which is not a number.",
                    {{"name", description.modelName}, {"causality", variable->causality}, {"variable", variable->name}, {"value", quotedValue(value)}});
            }
            givenVariables.push_back(variable);
        } else if (binding) {
            boundInputs.push_back(variable);
            boundTransforms.push_back(validateBindingTransform(binding->member("transform"), *variable, description.modelName));
        } else if (!variable->start || !std::isfinite(*variable->start)) {
            refuseFmu("fmuBindingMissing", "fmiResolver.startMissing", "FMU " + description.modelName + "'s " + (variable->causality == "parameter" ? "parameter" : "input") + " '" + variable->name +
                "' has no start value of its own, so it must be given one or bound.", {{"name", description.modelName}, {"causality", variable->causality}, {"variable", variable->name}});
        }
    }
    const bool keepTransforms = fittedInUse(&implementation);
    auto engineBindings = Value::array();
    for (const auto& binding : bindings.items) {
        const auto* kind = binding.member("kind");
        if (kind && kind->isString() && kind->text == "value") {
            auto entry = Value::object();
            if (const auto* key = binding.member("key")) entry.set("key", *key);
            entry.set("kind", Value::ofString("value"));
            if (const auto* value = binding.member("value")) entry.set("value", *value);
            engineBindings.items.push_back(std::move(entry));
            continue;
        }
        auto rest = binding;
        const auto* transform = binding.member("transform");
        rest.erase("transform");
        if (keepTransforms && jsonText::truthy(transform)) rest.set("transform", *transform);
        engineBindings.items.push_back(std::move(rest));
    }

    const auto* outputsGiven = implementation.member("outputs");
    const Value& outputs = outputsGiven && outputsGiven->isArray() ? *outputsGiven : emptyArray;
    const auto declaresOutput = [&](const std::string& key) {
        return std::any_of(outputs.items.begin(), outputs.items.end(), [&](const Value& output) {
            const auto* given = output.isObject() ? output.member("key") : nullptr;
            return given && given->isString() && given->text == key;
        });
    };
    for (const auto* variable : outputVariables) {
        const auto& key = outputKeys.get(variable->name);
        if (!declaresOutput(key)) {
            refuseFmu("fmuOutputMissing", "fmiResolver.outputMissing", "FMU " + guid + "'s output '" + variable->name + "' (binding key '" + key + "') has no entry in outputs.",
                {{"guid", guid}, {"variable", variable->name}, {"key", key}});
        }
    }
    for (const auto& output : outputs.items) {
        const auto* key = output.isObject() ? output.member("key") : nullptr;
        if (!key || !key->isString() || !outputKeys.hasKey(key->text)) {
            const auto keyText = jsonText::stringOf(key);
            refuseFmu("fmuOutputUnknown", "fmiResolver.outputUnknown", "Output key '" + keyText + "' does not name an output of FMU " + guid + ".", {{"key", keyText}, {"guid", guid}});
        }
    }
    const auto binaryPath = programPath(context, platformBinaryPath);
    if (modelExchange) {
        return resolveModelExchange(implementation, description, context, located, guid, version, contentHash, binaryPath, relativePath, inputKeys, outputKeys, outputVariables, outputs,
            boundInputs, boundTransforms, givenVariables, std::move(engineBindings));
    }
    GlueInputs glue;
    glue.description = &description;
    glue.binaryPath = binaryPath;
    glue.binaryRelativePath = relativePath;
    glue.resources = resourceLocation(context, located, description.fmiVersion);
    glue.guid = guid;
    glue.version = version;
    glue.contentHash = contentHash;
    glue.inputKeys = &inputKeys;
    glue.outputKeys = &outputKeys;
    glue.boundInputs = boundInputs;
    glue.boundTransforms = boundTransforms;
    glue.givenVariables = givenVariables;
    auto setsValueOutputs = Value::array();
    for (const auto& output : outputs.items) {
        auto entry = output;
        entry.set("setsValue", Value::ofBoolean(true));
        setsValueOutputs.items.push_back(std::move(entry));
    }
    auto resolved = implementation;
    resolved.set("kind", Value::ofString("cpp"));
    resolved.set("providerApiVersion", Value::ofNumber(1));
    resolved.set("source", Value::ofString(generateGlue(glue)));
    resolved.set("bindings", std::move(engineBindings));
    resolved.set("outputs", std::move(setsValueOutputs));
    return resolved;
}

// ---- Building an FMU from its sources, with --build-fmus (src/fmuBuilds.mjs buildInstalledFmu, src/fmuSourceBuild.mjs) -----------------

struct Language {
    std::string language;
    std::string standard;
};

std::optional<Language> languageOf(const std::optional<std::string>& name) {
    const auto text = trimmed(name.value_or("C"));
    static const std::regex cxx(R"(^C\+\+(\d\d)?$)");
    static const std::regex c(R"(^C(\d\d)?$)");
    std::smatch match;
    if (std::regex_match(text, match, cxx)) return Language{"c++", match[1].matched ? "c++" + match[1].str() : std::string()};
    if (!std::regex_match(text, match, c)) return std::nullopt;
    static const std::map<std::string, std::string> standards{{"89", "gnu89"}, {"90", "gnu90"}, {"99", "gnu99"}, {"11", "gnu11"}, {"17", "gnu17"}, {"18", "gnu17"}, {"23", "gnu2x"}};
    const auto found = match[1].matched ? standards.find(match[1].str()) : standards.end();
    return Language{"c", found == standards.end() ? std::string() : found->second};
}

// The flags a build description's compilerOptions may pass; anything else refuses the build, naming the flag.
std::pair<std::vector<std::string>, std::optional<std::string>> compilerOptionsOf(const std::string& text) {
    static const std::vector<std::regex> allowed = [] {
        std::vector<std::regex> patterns;
        for (const char* source : {R"(^-O[0-3sgz]?$)", R"(^-std=(c|gnu|c\+\+|gnu\+\+)\w+$)", R"(^-W(?![lap],)[A-Za-z0-9=+-]+$)", R"(^-w$)", R"(^-pedantic(-errors)?$)", R"(^-ansi$)",
                 R"(^-f(no-)?(rtti|exceptions|strict-aliasing|common|signed-char|unsigned-char|wrapv|PIC|pic|math-errno|inline|builtin)$)", R"(^-ffp-contract=(off|on)$)",
                 R"(^-g[0-3]?$)", R"(^-m(sse\d?(\.\d)?|avx2?|fma|arch=native)$)", R"(^/O[12dxits]$)", R"(^/W[0-4]$)", R"(^/w$)", R"(^/std:[a-z0-9+]+$)", R"(^/EH[a-z]+$)",
                 R"(^/GR-?$)", R"(^/fp:(precise|strict)$)", R"(^/Z[i7]$)"}) {
            patterns.emplace_back(source);
        }
        return patterns;
    }();
    std::vector<std::string> flags;
    std::istringstream stream(text);
    std::string flag;
    while (stream >> flag) {
        if (!std::any_of(allowed.begin(), allowed.end(), [&](const std::regex& pattern) { return std::regex_match(flag, pattern); })) return {{}, flag};
        flags.push_back(flag);
    }
    return {flags, std::nullopt};
}

std::string fileNameOf(const std::string& path) {
    const auto at = path.find_last_of("/\\");
    return at == std::string::npos ? path : path.substr(at + 1);
}

// The C driver beside a C++ compiler (src/fmuSourceBuild.mjs cDriverFor).
std::string cDriverFor(const std::string& cxxCompiler) {
    if (cxxCompiler.empty()) return {};
    const auto name = fileNameOf(cxxCompiler);
    const auto folder = cxxCompiler.substr(0, cxxCompiler.size() - name.size());
    static const std::regex selfC(R"(^(cl|zig)(\.exe)?$)", std::regex::icase);
    if (std::regex_match(name, selfC)) return cxxCompiler;
    auto mapped = std::regex_replace(name, std::regex(R"(clang\+\+)"), "clang", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(g\+\+)"), "gcc", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(^c\+\+)"), "cc", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(-c\+\+)"), "-cc", std::regex_constants::format_first_only);
    return mapped == name ? std::string() : folder + mapped;
}

std::string cxxDriverFor(const std::string& cCompiler) {
    if (cCompiler.empty()) return {};
    const auto name = fileNameOf(cCompiler);
    const auto folder = cCompiler.substr(0, cCompiler.size() - name.size());
    static const std::regex selfCxx(R"(^(cl|zig)(\.exe)?$)", std::regex::icase);
    if (std::regex_match(name, selfCxx)) return cCompiler;
    auto mapped = std::regex_replace(name, std::regex(R"(clang(?!\+))"), "clang++", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(gcc)"), "g++", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(^cc(?=$|-|\.exe$))"), "c++", std::regex_constants::format_first_only);
    mapped = std::regex_replace(mapped, std::regex(R"(-cc(?=$|-))"), "-c++", std::regex_constants::format_first_only);
    return mapped == name ? std::string() : folder + mapped;
}

struct CCompiler {
    std::string compiler;
    std::string flavor;
    std::string banner;
};

std::optional<CCompiler> tryCompiler(const std::string& compiler, const std::vector<std::string>& flavors) {
    static const std::regex zig(R"((^|[\\/])zig(\.exe)?$)", std::regex::icase);
    static const std::regex msvc(R"((^|[\\/])cl(\.exe)?$)", std::regex::icase);
    std::string banner;
    if (std::regex_search(compiler, zig)) {
        const auto result = cppToolchain::runProgram(compiler, {"version"});
        if (result.success && !trimmed(result.output).empty()) banner = "Zig " + trimmed(result.output);
    } else {
        const bool isMsvc = std::regex_search(compiler, msvc);
        const auto result = cppToolchain::runProgram(compiler, isMsvc ? std::vector<std::string>{} : std::vector<std::string>{"--version"});
        std::istringstream lines(result.output);
        std::string line;
        while (std::getline(lines, line)) {
            line = trimmed(line);
            if (line.empty()) continue;
            if (isMsvc) { if (line.find("Microsoft") != std::string::npos) { banner = line; break; } }
            else if (result.success) { banner = line; break; }
        }
    }
    if (banner.empty()) return std::nullopt;
    static const std::regex clangLike("clang|zig", std::regex::icase);
    const std::string flavor = std::regex_search(compiler, msvc) ? "msvc" : std::regex_search(compiler + " " + banner, clangLike) ? "clang" : "gcc";
    if (!flavors.empty() && std::find(flavors.begin(), flavors.end(), flavor) == flavors.end()) return std::nullopt;
    return CCompiler{compiler, flavor, banner};
}

// What the build says when this computer has no C compiler, per platform (src/fmuSourceBuild.mjs missingCompilerMessage, as it was).
Value missingCompilerMessage() {
#if defined(__APPLE__)
    return message("fmuBuild.noCompilerMac");
#elif defined(_WIN32)
    return message("fmuBuild.noCompilerWindows");
#else
    return message("fmuBuild.noCompilerLinux");
#endif
}

// A list said with "or" ("GCC or clang"): the app joins it as the person's language joins one (src/fmuRefusals.mjs).
Value eitherOf(const std::vector<std::string>& items) {
    auto value = Value::object();
    value.set("or", stringArray(items));
    return value;
}

// What to install when an FMU's sources need a compiler of `flavors` (an exporter recipe's) and this computer has none of them.
Value missingFlavorMessage(const std::vector<std::string>& flavors) {
    std::vector<std::string> names;
    for (const auto& flavor : flavors) names.push_back(flavor == "gcc" ? "GCC" : flavor == "clang" ? "clang" : flavor == "msvc" ? "MSVC" : flavor);
#if defined(_WIN32)
    return message("fmuBuild.needsFlavorWindows", {{"compilers", eitherOf(names)}});
#else
    return message("fmuBuild.needsFlavor", {{"compilers", eitherOf(names)}, {"install", missingCompilerMessage()}});
#endif
}

#if defined(_WIN32)
// MSVC's cl.exe as vswhere finds it (the Visual Studio Installer's own locator): the latest installation with the x64 build tools, its
// default tools version, the host and target of this computer's architecture.
std::optional<std::string> msvcByVswhere() {
    const auto variable = [](const char* name) { const char* value = std::getenv(name); return value ? std::string(value) : std::string(); };
    auto programFiles = variable("ProgramFiles(x86)");
    if (programFiles.empty()) programFiles = variable("ProgramFiles");
    if (programFiles.empty()) programFiles = "C:\\Program Files (x86)";
    const auto vswhere = programFiles + "\\Microsoft Visual Studio\\Installer\\vswhere.exe";
    std::error_code error;
    if (!std::filesystem::exists(pathOfUtf8(vswhere), error)) return std::nullopt;
    const auto found = cppToolchain::runProgram(vswhere, {"-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"});
    if (!found.success) return std::nullopt;
    std::istringstream lines(found.output);
    std::string installation;
    while (std::getline(lines, installation) && trimmed(installation).empty()) {}
    installation = trimmed(installation);
    if (installation.empty()) return std::nullopt;
    const auto version = readBytes(pathOfUtf8(installation + "\\VC\\Auxiliary\\Build\\Microsoft.VCToolsVersion.default.txt"));
    if (!version || trimmed(*version).empty()) return std::nullopt;
#if defined(_M_ARM64) || defined(__aarch64__)
    const std::string host = "arm64";
#else
    const std::string host = "x64";
#endif
    const auto compiler = installation + "\\VC\\Tools\\MSVC\\" + trimmed(*version) + "\\bin\\Host" + host + "\\" + host + "\\cl.exe";
    return std::filesystem::exists(pathOfUtf8(compiler), error) ? std::optional<std::string>(compiler) : std::nullopt;
}
#endif

// The C compiler a build uses, as the app found it (src/fmuSourceBuild.mjs findCCompiler, as it was): the C driver beside `cxxOverride` (the
// C++ compiler set in Settings › Providers, or Konjugate's own when it is the one chosen: toolchains::settingsCppCompiler), else the
// platform's own, kept to `flavors` (an exporter recipe's compilerFlavors) looked for in that order. The compiler, or what to install.
struct FoundCompiler {
    std::optional<CCompiler> compiler;
    Value problem;
};

FoundCompiler findCCompiler(const std::string& cxxOverride, const std::vector<std::string>& flavors) {
    if (!cxxOverride.empty()) {
        const auto driver = cDriverFor(cxxOverride);
        if (driver.empty()) return {std::nullopt, message("fmuBuild.overrideNoC", {{"compiler", Value::ofString(cxxOverride)}})};
        if (auto found = tryCompiler(driver, flavors)) return {found, {}};
        return {std::nullopt, message("fmuBuild.overrideCDoesNotRun", {{"compiler", Value::ofString(driver)}, {"install", missingCompilerMessage()}})};
    }
    std::vector<std::string> candidates;
#if defined(__APPLE__)
    if (const auto found = cppToolchain::runProgram("xcrun", {"-find", "clang"}); found.success && !trimmed(found.output).empty()) candidates.push_back(trimmed(found.output));
#elif defined(_WIN32)
    if (!flavors.empty()) {
        for (const auto& flavor : flavors) if (flavor != "msvc") candidates.push_back(flavor);
        if (std::find(flavors.begin(), flavors.end(), "msvc") != flavors.end()) {
            if (const auto msvc = msvcByVswhere()) candidates.push_back(*msvc);
        }
    } else {
        if (const auto msvc = msvcByVswhere()) candidates.push_back(*msvc);
        candidates.push_back("clang");
        candidates.push_back("gcc");
    }
#else
    candidates = {"cc", "gcc", "clang"};
#endif
    for (const auto& candidate : candidates) if (auto found = tryCompiler(candidate, flavors)) return {found, {}};
    return {std::nullopt, flavors.empty() ? missingCompilerMessage() : missingFlavorMessage(flavors)};
}

std::string headersSha256(const std::filesystem::path& headers) {
    std::vector<std::filesystem::path> files;
    std::error_code error;
    for (std::filesystem::recursive_directory_iterator it(headers, error), end; !error && it != end; it.increment(error)) {
        if (it->is_regular_file(error)) files.push_back(it->path());
    }
    std::sort(files.begin(), files.end(), [](const auto& left, const auto& right) { return utf8OfPath(left) < utf8OfPath(right); });
    Sha256 hash;
    for (const auto& path : files) {
        hash.update(genericUtf8(path.lexically_relative(headers)));
        hash.update(std::string_view("\0", 1));
        hash.update(readBytes(path).value_or(""));
        hash.update(std::string_view("\0", 1));
    }
    return hash.hex();
}

std::string replacedAll(std::string text, const std::string& from, const std::string& to) {
    if (from.empty()) return text;
    std::string out;
    std::size_t start = 0;
    for (auto at = text.find(from); at != std::string::npos; at = text.find(from, start)) {
        out += text.substr(start, at - start) + to;
        start = at + from.size();
    }
    return out + text.substr(start);
}

void writeJsonWhole(const std::filesystem::path& path, const Value& value) {
    const auto partial = path.string() + "." + randomSuffix() + ".partial";
    writeWhole(partial, jsonText::stringify(value));
    std::error_code error;
    std::filesystem::rename(partial, path, error);
    if (error) {
        std::filesystem::remove(partial, error);
        throw std::runtime_error("Could not write " + utf8OfPath(path) + ".");
    }
}

// Adds an archive to confirmed.json, one engine at a time (`confirmed.json.lock`, taken over when it is older than a minute, as a crashed
// engine leaves it), so builds of different archives confirmed at once are all kept.
void rememberConfirmedArchive(const std::filesystem::path& builds, const std::string& archiveSha256) {
    const auto path = builds / "confirmed.json";
    const auto lock = builds / "confirmed.json.lock";
    for (;;) {
        errno = 0;
        if (const auto handle = std::fopen(utf8OfPath(lock).c_str(), "wx")) {
            std::fclose(handle);
            break;
        }
        // Only a lock someone holds is waited for: a folder the lock cannot be made in (read-only, missing) is a failure, not a wait.
        if (errno != EEXIST && !std::filesystem::exists(lock)) throw std::runtime_error("could not make " + utf8OfPath(lock) + ": " + std::generic_category().message(errno));
        std::error_code error;
        const auto written = std::filesystem::last_write_time(lock, error);
        if (!error && std::filesystem::file_time_type::clock::now() - written > std::chrono::minutes(1)) {
            std::filesystem::remove(lock, error);
            continue;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    std::error_code ignored;
    try {
        auto confirmed = readJsonFile(path).value_or(Value::array());
        if (!confirmed.isArray()) confirmed = Value::array();
        if (std::none_of(confirmed.items.begin(), confirmed.items.end(), [&](const Value& item) { return item.isString() && item.text == archiveSha256; })) {
            confirmed.items.push_back(Value::ofString(archiveSha256));
            writeJsonWhole(path, confirmed);
        }
    } catch (...) {
        std::filesystem::remove(lock, ignored);
        throw;
    }
    std::filesystem::remove(lock, ignored);
}

// The archive's pointer to its latest build and to the build for this modelIdentifier; run in place of a binary of its own when the person
// asked for it (`prefer`), or asked before.
void pointTo(const std::filesystem::path& builds, const std::string& archiveSha256, const std::string& key, const std::string& modelIdentifier, bool prefer = false) {
    const auto before = readPointer(builds, archiveSha256);
    auto byIdentifier = Value::object();
    if (before) for (const auto& [identifier, value] : before->byIdentifier) byIdentifier.set(identifier, Value::ofString(value));
    byIdentifier.set(modelIdentifier, Value::ofString(key));
    auto pointer = Value::object();
    pointer.set("key", Value::ofString(key));
    if (prefer || (before && before->preferred)) pointer.set("preferred", Value::ofBoolean(true));
    pointer.set("byIdentifier", std::move(byIdentifier));
    std::error_code error;
    std::filesystem::create_directories(builds / "byArchive", error);
    writeJsonWhole(builds / "byArchive" / (archiveSha256 + ".json"), pointer);
}

// The first line of a failed build's log a person needs: the compiler's first error, else its first words; empty when it said nothing.
std::string firstError(const std::string& log) {
    std::istringstream lines(log);
    std::string line;
    std::string firstWords;
    static const std::regex errorLine(R"(\b(fatal )?error\b)", std::regex::icase);
    static const std::regex compilingFailed(R"(^Compiling .* failed:$)");
    while (std::getline(lines, line)) {
        line = trimmed(line);
        if (line.empty()) continue;
        if (std::regex_search(line, errorLine) && !std::regex_match(line, compilingFailed)) return line;
        if (firstWords.empty() && !(line.size() >= 8 && line.compare(line.size() - 8, 8, " failed:") == 0)) firstWords = line;
    }
    return firstWords;
}

std::string isoNow() {
    const auto now = std::chrono::system_clock::now();
    const auto seconds = std::chrono::system_clock::to_time_t(now);
    const auto milliseconds = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count() % 1000;
    std::tm parts{};
#if defined(_WIN32)
    gmtime_s(&parts, &seconds);
#else
    gmtime_r(&seconds, &parts);
#endif
    char buffer[40];
    std::snprintf(buffer, sizeof buffer, "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", parts.tm_year + 1900, parts.tm_mon + 1, parts.tm_mday, parts.tm_hour, parts.tm_min, parts.tm_sec,
        static_cast<int>(milliseconds));
    return buffer;
}

// The cache named, or, with none (no home folder to find the app's), a folder of this user's own in the temporary folder: on a computer
// others use too, a shared name there could be made first by another user, with FMUs or builds of theirs in it.
std::filesystem::path cacheRoot(const FmuContext& context) {
    if (!context.cache.empty()) {
        // A cache someone else may write in is not used: a build or an FMU put there would be loaded as this user's (runFolders.hpp).
        requireOwnCache(context.cache);
        pruneCache(context.cache);
        return context.cache;
    }
    std::error_code error;
    const auto temporary = std::filesystem::temp_directory_path(error);
#if defined(_WIN32)
    return temporary / "konjugate-engine-cache";
#else
    const auto folder = temporary / ("konjugate-engine-cache-" + std::to_string(::getuid()));
    ::mkdir(folder.c_str(), 0700);
    struct stat status {};
    if (::lstat(folder.c_str(), &status) != 0 || !S_ISDIR(status.st_mode) || status.st_uid != ::getuid() || (status.st_mode & 077) != 0) {
        throw std::runtime_error(utf8OfPath(folder) + " is not a folder of this user's own; name a cache folder with --cache.");
    }
    return folder;
#endif
}

// A refusal saying a sentence the app has (`sentence`, message()): its key as the messageKey, its values as the refusal's, a sentence or
// list among them as `<name>Json` (src/fmuRefusals.mjs).
[[noreturn]] void refuseSaying(const std::string& code, const Value& sentence, const Values& more = {}) {
    Values values = more;
    if (const auto* given = sentence.member("values"); given && given->isObject()) {
        for (const auto& [name, value] : given->members) {
            if (value.isString()) values.emplace_back(name, value.text);
            else values.emplace_back(name + "Json", jsonText::stringify(value));
        }
    }
    refuseFmu(code, jsonText::stringOf(sentence.member("message")), englishOf(sentence), values);
}

// A build that ran and failed: the compiler's first error (empty when it said nothing) and its whole output.
struct BuildFailure : std::runtime_error {
    BuildFailure(std::string firstGiven, std::string logGiven) : std::runtime_error(firstGiven), first(std::move(firstGiven)), log(std::move(logGiven)) {}
    std::string first;
    std::string log;
};

// The family of a compiler a build description asks for (src/fmuSourceBuild.mjs, as it was): msvc, clang, gcc or its own name.
std::string compilerFamily(const std::string& name) {
    auto text = fileNameOf(name);
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    static const std::regex cl(R"(^cl(\.exe)?$)");
    static const std::regex msvc("msvc|microsoft");
    static const std::regex gcc(R"(gcc|g\+\+|^cc$)");
    if (std::regex_search(text, cl) || std::regex_search(text, msvc)) return "msvc";
    if (text.find("clang") != std::string::npos) return "clang";
    if (std::regex_search(text, gcc)) return "gcc";
    return text;
}

// A build lock's text: this engine's process, this computer's name and the time (seconds since 1970) its build may run until.
std::string thisComputerName() {
#if defined(_WIN32)
    const char* name = std::getenv("COMPUTERNAME");
    return name ? name : "";
#else
    char name[256] = {};
    return ::gethostname(name, sizeof name - 1) == 0 ? std::string(name) : std::string();
#endif
}

long long secondsNow() { return static_cast<long long>(std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count()); }

// The computer's name as a lock gives it: one word, spaces made underscores, "-" when it has none.
std::string lockComputerName() {
    auto computer = thisComputerName();
    std::replace_if(computer.begin(), computer.end(), [](unsigned char c) { return std::isspace(c) != 0; }, '_');
    return computer.empty() ? std::string("-") : computer;
}

std::string buildLockText(long long seconds) {
#if defined(_WIN32)
    const long long process = static_cast<long long>(::_getpid());
#else
    const long long process = static_cast<long long>(::getpid());
#endif
    return std::to_string(process) + " " + lockComputerName() + " " + std::to_string(secondsNow() + seconds);
}

// Whether a build lock's holder has gone: its time is past, or it is this computer's and its process has ended; a lock in another form (an
// older engine's, the app's) after ten minutes, as before.
bool buildLockAbandoned(const std::filesystem::path& lock) {
    std::ifstream stream(lock);
    long long process = 0, until = 0;
    std::string computer;
    if (stream >> process >> computer >> until && process > 0) {
        if (secondsNow() > until) return true;
#if !defined(_WIN32)
        if (computer == lockComputerName() && computer != "-" && ::kill(static_cast<pid_t>(process), 0) != 0 && errno == ESRCH) return true;
#endif
        return false;
    }
    std::error_code error;
    const auto written = std::filesystem::last_write_time(lock, error);
    return !error && std::filesystem::file_time_type::clock::now() - written > std::chrono::minutes(10);
}

// How a build from sources goes (the app's Build button, `buildFmu`; a run's --build-fmus): where its builds are kept, the C compiler given
// (else found as the app finds it), whether it builds again when a build is kept, runs in place of the FMU's own binary, may run without
// asking, and its progress and whether it should stop.
struct BuildRequest {
    std::filesystem::path builds;
    std::string compiler;
    bool force = false;
    bool prefer = false;
    bool confirmed = true;
    int timeoutSeconds = 300; // the whole build's limit (five minutes, as the app always built)
    std::function<void(std::size_t, std::size_t, const std::string&)> onStep;
    std::function<bool()> cancelled;
};

// "built" or "cached" with the build's record and library; "confirm" with what the person is asked before the first build of an archive on
// this computer; "cancelled".
struct BuildOutcome {
    std::string status;
    Value record;
    std::filesystem::path libraryPath;
    Value notes = Value::array();
    Value summary;
};

// Builds the FMU at `root` from its sources for the interface a node runs it in (`fmuInterface`, "" for its default), as the app's Build from
// its sources built it (src/fmuBuilds.mjs buildInstalledFmu and src/fmuSourceBuild.mjs, as they were), or finds that build: the same plan,
// compiler, key, record and pointer, so a build either made is the other's. Refuses (CodedError) what cannot be built, saying why; throws
// BuildFailure for a build that failed.
BuildOutcome buildFromSources(const FmuContext& context, const std::filesystem::path& root, const Description& description, const std::optional<std::string>& archiveSha256,
                              const std::string& fmuInterface, const BuildRequest& request) {
    const auto& name = description.modelName;
    if (!archiveSha256 || !isSha256Text(*archiveSha256)) {
        refuseFmu("fmuBuildFailed", "fmuBuild.cannotBuild", "Konjugate cannot build " + name + ": its archive is not known (install it again in the app).", {{"name", name}});
    }
    FmuFiles files{root};
    const auto build = buildInformationOf(files, description, fmuInterface);
    if (!build) refuseFmu("fmuBuildFailed", "fmuBuild.noInformation", name + " carries no build information (no buildDescription.xml and no <SourceFiles>).", {{"name", name}});
    const auto cannotBuild = [&](const Value& problem) {
        refuseSaying("fmuBuildFailed", message("fmuBuild.cannotBuild", {{"name", Value::ofString(name)}, {"problem", problem}}));
    };
    if (!build->problems.empty()) cannotBuild(build->problems.front());
    const RunFolders folders{context.library, context.toolchains, context.cache};
    std::optional<CCompiler> compiler;
    if (!request.compiler.empty()) {
        compiler = tryCompiler(request.compiler, {});
        if (!compiler) refuseSaying("fmuBuildFailed", missingCompilerMessage());
    } else {
        auto found = findCCompiler(toolchains::settingsCppCompiler(folders), {});
        if (!found.compiler) refuseSaying("fmuBuildFailed", found.problem);
        compiler = found.compiler;
    }
    const auto& recipe = build->recipe;
    // An exporter whose sources compile with some compilers only (OpenModelica's: GCC or clang) is built with one of them, found on this
    // computer when the compiler is another (MSVC, on Windows), or refused saying why and what to install.
    if (recipe && !recipe->compilerFlavors.empty() && std::find(recipe->compilerFlavors.begin(), recipe->compilerFlavors.end(), compiler->flavor) == recipe->compilerFlavors.end()) {
        auto fitting = findCCompiler({}, recipe->compilerFlavors);
        if (!fitting.compiler) {
            refuseSaying("fmuBuildFailed", message("fmuBuild.cannotBuildWith", {{"name", Value::ofString(name)}, {"compiler", Value::ofString(compiler->banner)},
                {"reason", message("fmuBuild.openModelicaGnuC")}, {"install", fitting.problem}}));
        }
        compiler = fitting.compiler;
    }
    const auto sdk = engineSdkDirectory();
    const auto headersDirectory = sdk / "include" / "fmiStandard";
    const auto& builds = request.builds;
    std::error_code error;
    std::filesystem::create_directories(builds, error);
    const auto folder = builds / ("building-" + randomSuffix());
    struct Cleanup {
        std::filesystem::path folder;
        std::filesystem::path lock;
        ~Cleanup() {
            std::error_code ignored;
            if (!lock.empty()) std::filesystem::remove(lock, ignored);
            std::filesystem::remove_all(folder, ignored);
        }
    } cleanup{folder, {}};
    std::filesystem::create_directories(folder, error);
    // Links among the sources are left out: one could copy a file from anywhere on this computer into the build.
    std::filesystem::copy(root / "sources", folder / "sources", std::filesystem::copy_options::recursive | std::filesystem::copy_options::skip_symlinks, error);
    if (error) refuseFmu("fmuBuildFailed", "fmuBuild.cannotBuild", "Konjugate cannot build " + name + ": its sources could not be copied (" + error.message() + ").", {{"name", name}});
    const auto modelIdentifier = build->modelIdentifier.value_or(description.modelIdentifier);
    const auto libraryName = modelIdentifier + thisMachine().extension;
    // The library is written under that name in the build's folder: a modelIdentifier with a path in it would write it elsewhere.
    if (!safeFileName(libraryName)) cannotBuild(message("fmuBuild.unsafeFile", {{"file", Value::ofString(libraryName)}}));

    // The plan (src/fmuSourceBuild.mjs fmuSourceBuildPlan, as it was).
    const int major = description.fmi3() ? 3 : 2;
    cppToolchain::SourceLibraryPlan plan;
    plan.sourceRoot = folder / "sources";
    plan.objectDirectory = folder / "objects";
    plan.artifactPath = folder / pathOfUtf8(libraryName);
    plan.timeoutSeconds = request.timeoutSeconds;
    plan.includeFirst.push_back(headersDirectory / ("fmi" + std::to_string(major)));
    if (!build->configuration) cannotBuild(message("fmuBuild.saysNothing"));
    BuildOutcome outcome;
    std::optional<Value> refusedOption;
    for (const auto& set : build->configuration->sourceFileSets) {
        const auto language = languageOf(set.language);
        if (!language) continue;
        const auto [flags, refused] = set.compilerOptions ? compilerOptionsOf(*set.compilerOptions) : std::pair<std::vector<std::string>, std::optional<std::string>>{};
        if (refused && !refusedOption) refusedOption = message("fmuBuild.refusedOption", {{"option", Value::ofString(*refused)}});
        // A build description asking for another compiler is said, and built with this one.
        if (set.compiler && compilerFamily(*set.compiler) != compilerFamily(compiler->flavor)) {
            outcome.notes.items.push_back(message("fmuBuild.otherCompiler", {{"asked", Value::ofString(*set.compiler)}, {"used", Value::ofString(compiler->flavor)}}));
        }
        cppToolchain::SourceSet entry;
        entry.language = language->language;
        entry.standard = language->standard;
        for (const auto& file : set.sourceFiles) if (recipeCompiles(recipe, file)) entry.files.push_back(file);
        entry.definitions.push_back("FMI" + std::to_string(major) + "_OVERRIDE_FUNCTION_PREFIX");
        for (const auto& definition : set.definitions) entry.definitions.push_back(definition.value ? definition.name + "=" + *definition.value : definition.name);
        if (recipe) for (const auto& definition : recipe->definitions) entry.definitions.push_back(definition);
        entry.includeDirectories = set.includeDirectories;
        if (recipe) for (const auto& directory : recipe->includeDirectories) entry.includeDirectories.push_back(directory);
        entry.options = flags;
        if (recipe) {
            if (const auto found = recipe->compilerOptions.find(compiler->flavor); found != recipe->compilerOptions.end()) for (const auto& option : found->second) entry.options.push_back(option);
        }
        plan.sets.push_back(std::move(entry));
    }
    if (refusedOption) cannotBuild(*refusedOption);
    plan.libraries = {"m"};
    if (recipe) for (const auto& library : recipe->libraries) if (std::find(plan.libraries.begin(), plan.libraries.end(), library) == plan.libraries.end()) plan.libraries.push_back(library);
    plan.threads = recipe && recipe->threads;
    const bool anyCxx = std::any_of(plan.sets.begin(), plan.sets.end(), [](const auto& set) { return set.language == "c++"; });
    const auto cxx = anyCxx ? (cxxDriverFor(compiler->compiler).empty() ? compiler->compiler : cxxDriverFor(compiler->compiler)) : std::string();
    const auto steps = cppToolchain::sourceLibrarySteps(plan, compiler->compiler, cxx);

    // The key (src/fmuBuilds.mjs buildKey, as it was), over the steps with the build's folders named alike.
    auto stepsValue = Value::array();
    for (const auto& step : steps) {
        auto entry = Value::object();
        entry.set("what", Value::ofString(step.what));
        entry.set("compiler", Value::ofString(step.compiler));
        entry.set("arguments", stringArray(step.arguments));
        stepsValue.items.push_back(std::move(entry));
    }
    const auto inner = [](const std::filesystem::path& path) { const auto text = jsonText::quoted(utf8OfPath(path)); return text.substr(1, text.size() - 2); };
    const auto portable = jsonText::parse(replacedAll(replacedAll(jsonText::stringify(stepsValue), inner(folder), "<build>"), inner(headersDirectory), "<headers>"));
    auto keyed = Value::object();
    keyed.set("archiveSha256", Value::ofString(*archiveSha256));
    keyed.set("compiler", Value::ofString(compiler->compiler));
    keyed.set("banner", Value::ofString(compiler->banner));
    keyed.set("tuple", Value::ofString(platformTuple()));
    keyed.set("steps", portable);
    Value recipeValue;
    if (recipe) {
        recipeValue = Value::object();
        recipeValue.set("name", Value::ofString(recipe->name));
        recipeValue.set("version", Value::ofNumber(recipe->version));
    }
    keyed.set("recipe", recipeValue);
    keyed.set("headers", Value::ofString(headersSha256(headersDirectory)));
    const auto key = sha256Hex(jsonText::stringify(keyed));
    const auto kept = [&]() -> bool {
        auto cached = cachedBuild(builds, key);
        if (!cached) return false;
        pointTo(builds, *archiveSha256, key, modelIdentifier, request.prefer);
        outcome.status = "cached";
        outcome.record = cached->record;
        outcome.libraryPath = cached->libraryPath;
        return true;
    };
    if (!request.force && kept()) return outcome;
    // Konjugate asks before the first build of an archive on this computer (confirmed.json keeps the archives it may build).
    const auto confirmedPath = builds / "confirmed.json";
    auto confirmed = readJsonFile(confirmedPath).value_or(Value::array());
    if (!confirmed.isArray()) confirmed = Value::array();
    const bool known = std::any_of(confirmed.items.begin(), confirmed.items.end(), [&](const Value& item) { return item.isString() && item.text == *archiveSha256; });
    if (!known) {
        if (!request.confirmed) {
            auto summary = Value::object();
            summary.set("name", Value::ofString(name));
            summary.set("modelIdentifier", Value::ofString(modelIdentifier));
            summary.set("fmiVersion", Value::ofString(description.fmiVersion));
            summary.set("tuple", Value::ofString(platformTuple()));
            summary.set("sourceFileCount", Value::ofNumber(build->sourceFileCount));
            summary.set("language", Value::ofString(build->language));
            summary.set("from", Value::ofString(build->from));
            if (build->exporter) {
                auto exporter = Value::object();
                exporter.set("id", Value::ofString(build->exporter->id));
                exporter.set("name", Value::ofString(build->exporter->name));
                exporter.set("version", Value::ofString(build->exporter->version));
                summary.set("exporter", std::move(exporter));
            } else {
                summary.set("exporter", Value());
            }
            summary.set("compiler", Value::ofString(compiler->compiler));
            summary.set("banner", Value::ofString(compiler->banner));
            summary.set("notes", outcome.notes);
            std::vector<std::string> sourceFiles;
            std::vector<std::string> definitions;
            for (const auto& set : plan.sets) {
                sourceFiles.insert(sourceFiles.end(), set.files.begin(), set.files.end());
                for (const auto& definition : set.definitions) if (std::find(definitions.begin(), definitions.end(), definition) == definitions.end()) definitions.push_back(definition);
            }
            summary.set("files", stringArray(sourceFiles));
            summary.set("definitions", stringArray(definitions));
            summary.set("recipe", recipe ? Value::ofString(recipe->name) : Value());
            summary.set("hasOwnBinary", Value::ofBoolean(request.prefer));
            outcome.status = "confirm";
            outcome.summary = std::move(summary);
            return outcome;
        }
        // Read again and written under a lock of its own: two engines confirming different archives at once keep both.
        rememberConfirmedArchive(builds, *archiveSha256);
    }
    // One build of a key at a time (another window's or engine's building the same FMU): wait for it, then take its build. The lock says who
    // holds it and until when its build may run (its own --timeout, and two minutes to keep it): taken over once that has passed, or at once
    // when its engine, on this computer, has ended.
    const auto lock = builds / (key + ".lock");
    for (;;) {
        std::error_code lockError;
        errno = 0;
        const auto handle = std::fopen(utf8OfPath(lock).c_str(), "wx");
        if (handle) {
            std::fprintf(handle, "%s\n", buildLockText(request.timeoutSeconds + 120).c_str());
            std::fclose(handle);
            cleanup.lock = lock;
            break;
        }
        // A lock that cannot be made at all (a read-only or missing folder) would be waited for forever.
        if (errno != EEXIST && !std::filesystem::exists(lock, lockError)) {
            const auto reason = std::generic_category().message(errno);
            throw BuildFailure("Konjugate could not build " + name + ": " + utf8OfPath(builds) + " cannot be written in (" + reason + ").", reason);
        }
        if (buildLockAbandoned(lock)) {
            std::filesystem::remove(lock, lockError);
            continue;
        }
        if (request.cancelled && request.cancelled()) {
            outcome.status = "cancelled";
            return outcome;
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(200));
        if (!std::filesystem::exists(lock, lockError) && kept()) return outcome;
    }
    std::cerr << "Building " << name << " from its sources with " << compiler->banner << ".\n";
    bool stopped = false;
    try {
        cppToolchain::buildSourceLibrary(plan, steps, [&](std::size_t index, std::size_t count, const cppToolchain::BuildStep& step) {
            // Stopped between steps: the file being compiled is finished first.
            if (request.cancelled && request.cancelled()) {
                stopped = true;
                throw std::runtime_error("cancelled");
            }
            if (request.onStep) request.onStep(index, count, step.what);
        });
    } catch (const std::exception& failure) {
        if (stopped) {
            outcome.status = "cancelled";
            return outcome;
        }
        throw BuildFailure(firstError(failure.what()), trimmed(failure.what()));
    }
    // A compiler that said it succeeded but left no library (or an empty one) has not built it: never kept as a build.
    const auto built = readBytes(plan.artifactPath);
    if (!built || built->empty()) throw BuildFailure("The compiler made no library (" + libraryName + ").", "The compiler finished without making " + libraryName + ".");
    const auto& library = *built;
    auto record = Value::object();
    record.set("key", Value::ofString(key));
    record.set("archiveSha256", Value::ofString(*archiveSha256));
    record.set("name", Value::ofString(name));
    record.set("modelIdentifier", Value::ofString(modelIdentifier));
    record.set("fmiVersion", Value::ofString(description.fmiVersion));
    record.set("tuple", Value::ofString(platformTuple()));
    record.set("compiler", Value::ofString(compiler->compiler));
    record.set("banner", Value::ofString(compiler->banner));
    record.set("recipe", recipeValue);
    record.set("from", Value::ofString(build->from));
    record.set("sourceFileCount", Value::ofNumber(build->sourceFileCount));
    record.set("steps", portable);
    record.set("library", Value::ofString(libraryName));
    record.set("librarySha256", Value::ofString(sha256Hex(library)));
    record.set("builtAt", Value::ofString(isoNow()));
    std::vector<std::string> logLines;
    for (const auto& step : portable.items) {
        std::string line = jsonText::stringOf(step.member("what")) + "\n  " + jsonText::stringOf(step.member("compiler"));
        if (const auto* arguments = step.member("arguments")) for (const auto& argument : arguments->items) line += " " + argument.text;
        logLines.push_back(std::move(line));
    }
    std::string log;
    for (std::size_t index = 0; index < logLines.size(); ++index) log += (index ? "\n" : "") + logLines[index];
    log += "\n";
    const auto partial = builds / (key + ".partial");
    std::filesystem::remove_all(partial, error);
    std::filesystem::create_directories(partial, error);
    writeWhole(partial / pathOfUtf8(libraryName), library);
    writeWhole(partial / "build.log", log);
    writeWhole(partial / "build.json", jsonText::stringify(record, 2));
    std::filesystem::remove_all(builds / key, error);
    std::filesystem::rename(partial, builds / key, error);
    if (error) throw BuildFailure("Konjugate could not keep the build of " + name + ": " + error.message(), error.message());
    pointTo(builds, *archiveSha256, key, modelIdentifier, request.prefer);
    outcome.status = "built";
    outcome.record = std::move(record);
    outcome.libraryPath = builds / key / pathOfUtf8(libraryName);
    return outcome;
}

// Builds the FMU's sources for the node's interface into the cache, as the app's Build from its sources builds them into the library, or
// finds that build there (a run's --build-fmus). Throws a refusal naming why it cannot be built, or the compiler's first error.
std::optional<std::filesystem::path> builtHere(const FmuContext& context, Located& located, const Description& description, const std::string& fmuInterface) {
    BuildRequest request;
    request.builds = cacheRoot(context) / "fmuBuilds";
    try {
        const auto outcome = buildFromSources(context, located.root, description, archiveOf(located), fmuInterface, request);
        return outcome.libraryPath.parent_path();
    } catch (const BuildFailure& failure) {
        const auto first = failure.first.empty() ? std::string("The compiler stopped without saying why.") : failure.first;
        refuseFmu("fmuBuildFailed", "fmuBuild.failed", "Konjugate could not build " + description.modelName + ": " + first, {{"name", description.modelName}, {"message", first}});
    }
}

// ---- Kept FMUs, unpacked into the cache by their archive's SHA-256 -------------------------------------------------------------------

// Whether a folder holds the archive's files as they were unpacked: its record names the archive, and every file is there with its size.
bool unpackedIntact(const std::filesystem::path& folder, const std::string& sha256) {
    const auto meta = readJsonFile(folder / "fmuMeta.json");
    if (!meta || !meta->isObject() || jsonText::stringOf(meta->member("archiveSha256")) != sha256) return false;
    const auto* files = meta->member("files");
    if (!files || !files->isObject()) return false;
    for (const auto& [name, size] : files->members) {
        if (!safeRelativePath(name)) return false;
        std::error_code error;
        const auto actual = std::filesystem::file_size(folder / pathOfUtf8(name), error);
        if (error || !size.isNumber() || static_cast<double>(actual) != size.number) return false;
    }
    return true;
}

std::filesystem::path unpackKept(const ProjectAttachment& attachment, const FmuContext& context) {
    const auto folder = cacheRoot(context) / "fmus" / attachment.sha256;
    if (unpackedIntact(folder, attachment.sha256)) {
        markUsed(folder);
        return folder;
    }
    std::vector<zip::Entry> entries;
    try {
        entries = zip::readArchive(attachment.bytes);
    } catch (const zip::ZipError& error) {
        refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", "The project's FMU " + attachment.name + " cannot be read: " + error.what(), {{"name", attachment.name}, {"reason", error.what()}});
    }
    std::error_code error;
    std::filesystem::create_directories(folder.parent_path(), error);
    const auto partial = folder.parent_path() / (attachment.sha256 + "." + randomSuffix() + ".tmp");
    try {
        auto files = Value::object();
        for (const auto& entry : entries) {
            if (!safeRelativePath(entry.name)) throw std::runtime_error("unsafe entry path " + entry.name);
            // The record of the unpacked copy is Konjugate's own, as an installed FMU's is (src/fmuPackage.mjs writes it over one the
            // archive holds): an archive's own would be overwritten, and the copy never found whole, unpacked again on every run.
            if (entry.name == "fmuMeta.json") continue;
            const auto path = partial / pathOfUtf8(entry.name);
            std::filesystem::create_directories(path.parent_path(), error);
            writeWhole(path, entry.bytes);
            files.set(entry.name, Value::ofNumber(static_cast<double>(entry.bytes.size())));
        }
        auto meta = Value::object();
        meta.set("archiveSha256", Value::ofString(attachment.sha256));
        meta.set("name", Value::ofString(attachment.name));
        meta.set("files", std::move(files));
        writeWhole(partial / "fmuMeta.json", jsonText::stringify(meta));
    } catch (const std::exception& failure) {
        std::filesystem::remove_all(partial, error);
        refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", "The project's FMU " + attachment.name + " could not be unpacked into the cache: " + failure.what(),
            {{"name", attachment.name}, {"reason", failure.what()}});
    }
    // A copy another engine put in place meanwhile is kept (it may be running from it); only a damaged one is replaced.
    if (std::filesystem::exists(folder, error) && !unpackedIntact(folder, attachment.sha256)) std::filesystem::remove_all(folder, error);
    std::filesystem::rename(partial, folder, error);
    if (error) {
        // Another engine unpacked it meanwhile.
        std::error_code ignored;
        std::filesystem::remove_all(partial, ignored);
        if (!unpackedIntact(folder, attachment.sha256)) {
            refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", "The project's FMU " + attachment.name + " could not be unpacked into the cache: " + error.message(),
                {{"name", attachment.name}, {"reason", error.message()}});
        }
    }
    return folder;
}

// ---- Finding and reading a node's FMU --------------------------------------------------------------------------------------------

const ProjectAttachment* keptAttachment(const Value& implementation, const FmuContext& context) {
    const auto* sha = implementation.member("fmuSha256");
    if (!context.attachments || !sha || !sha->isString() || sha->text.empty()) return nullptr;
    for (const auto& attachment : *context.attachments) if (attachment.kind == "fmu" && attachment.sha256 == sha->text) return &attachment;
    return nullptr;
}

// Where the node's FMU is; with `refusing`, a refusal for a reference that names none, else nullopt.
std::optional<Located> locate(const Value& implementation, const FmuContext& context, bool refusing) {
    const auto* guid = implementation.member("fmuId");
    const auto* version = implementation.member("fmuVersion");
    if (!guid || !guid->isString() || guid->text.empty() || !version || !version->isString() || !isVersionText(version->text)) {
        if (!refusing) return std::nullopt;
        refuseFmu("fmuReferenceInvalid", "fmiResolver.referenceMissing", "An fmi implementation requires fmuId and fmuVersion.");
    }
    if (const auto* attachment = keptAttachment(implementation, context)) {
        Located located;
        located.root = unpackKept(*attachment, context);
        located.kept = true;
        located.archiveSha256 = attachment->sha256;
        located.archiveKnown = true;
        return located;
    }
    if (context.library.empty()) {
        if (!refusing) return std::nullopt;
        refuseFmu("fmuNotInstalled", "fmiResolver.notInstalled", "FMU " + guid->text + " version " + version->text + " is not installed, and no library is named: give one with --library, "
            "or save the project with its FMU kept in it.", {{"guid", guid->text}, {"version", version->text}});
    }
    const auto fmusRoot = normalAbsolute(context.library / "fmus");
    const auto root = normalAbsolute(fmusRoot / pathOfUtf8(guid->text) / pathOfUtf8(version->text));
    // The guid is one folder's name: `a/../b` would land inside but on another FMU's folder.
    if (!safeFileName(guid->text) || !safeFileName(version->text) || !strictlyInside(root, fmusRoot)) {
        if (!refusing) return std::nullopt;
        refuseFmu("fmuReferenceInvalid", "fmiResolver.unsafePath", "The FMU reference path is unsafe.");
    }
    Located located;
    located.root = root;
    return located;
}

std::string modelDescriptionText(const Located& located, const Value& implementation, const FmuContext& context) {
    if (auto text = readBytes(located.root / "modelDescription.xml")) return std::move(*text);
    const auto guid = jsonText::stringOf(implementation.member("fmuId"));
    const auto version = jsonText::stringOf(implementation.member("fmuVersion"));
    refuseFmu("fmuNotInstalled", "fmiResolver.notInstalled", "FMU " + guid + " version " + version + " is not installed in the library (" + utf8OfPath(context.library) +
        "): add it in the app, name another library with --library, or save the project with its FMU kept in it.", {{"guid", guid}, {"version", version}});
}

Description describedOrRefused(const std::string& xmlText) {
    try {
        return parseModelDescription(xmlText);
    } catch (const DescriptionError& error) {
        Values values(error.values.begin(), error.values.end());
        refuseFmu("fmuDescriptionInvalid", error.key, error.what(), values);
    }
}

// ---- The document ------------------------------------------------------------------------------------------------------------------

bool isSwitchedOff(const Value& node) {
    const auto* enabled = node.member("enabled");
    return enabled && enabled->kind == Value::Kind::boolean && !enabled->boolean;
}

bool resolveDocument(Value& document, const FmuContext& context) {
    bool changed = false;
    auto* nodes = document.member("nodes");
    if (nodes && nodes->isArray()) {
        // --no-fmus refuses any project with an FMU node, switched off or not (docs/proposals/cliFmuProjects.md, Trust).
        if (context.noFmus) {
            for (const auto& node : nodes->items) {
                if (!node.isObject() || !isFmiImplementation(node.member("implementation"))) continue;
                const auto label = nodeLabel(node);
                refuseFmu("fmuNotAllowed", "fmiResolver.notAllowed", "Node '" + label + "' has an FMU, and --no-fmus refuses any project with one.", {{"node", label}});
            }
        }
        // A switched-off node is not run: its FMU is not looked for, and it reaches the engine without it.
        for (auto& node : nodes->items) {
            if (!node.isObject() || !isSwitchedOff(node) || !isFmiImplementation(node.member("implementation"))) continue;
            node.erase("implementation");
            changed = true;
        }
        // A node in use as its fitted version runs its fitted equations (fittedParts.cpp), not its FMU: it is left as it is, its FMU not looked
        // for, as a plugin's fitted version is and as the web edition leaves it.
        // An FMU that may be loaded only once in a process cannot be two nodes: refused, naming them.
        std::vector<std::pair<std::string, std::vector<Value*>>> byFmu;
        for (auto& node : nodes->items) {
            const auto* implementation = node.isObject() ? node.member("implementation") : nullptr;
            if (!isFmiImplementation(implementation) || fittedInUse(implementation)) continue;
            const auto* guid = implementation->member("fmuId");
            if (!guid || !guid->isString()) continue;
            const auto key = guid->text + "@" + jsonText::stringOf(implementation->member("fmuVersion"));
            auto found = std::find_if(byFmu.begin(), byFmu.end(), [&](const auto& entry) { return entry.first == key; });
            if (found == byFmu.end()) byFmu.emplace_back(key, std::vector<Value*>{&node});
            else found->second.push_back(&node);
        }
        for (const auto& [key, group] : byFmu) {
            if (group.size() < 2) continue;
            const auto& first = *group.front()->member("implementation");
            const auto located = locate(first, context, false);
            if (!located) continue;
            const auto xmlText = readBytes(located->root / "modelDescription.xml");
            if (!xmlText) continue;
            const auto description = describedOrRefused(*xmlText);
            const bool once = std::any_of(group.begin(), group.end(), [&](const Value* node) {
                const auto* requested = node->member("implementation")->member("interface");
                const auto fmuInterface = chosenFmuInterface(description, requested && requested->isString() ? requested->text : std::string());
                return fmuInterface == "modelExchange" ? description.modelExchange->canBeInstantiatedOnlyOncePerProcess
                                                       : (description.coSimulation && description.coSimulation->canBeInstantiatedOnlyOncePerProcess);
            });
            if (!once) continue;
            std::vector<std::string> names;
            for (const auto* node : group) names.push_back("'" + nodeLabel(*node) + "'");
            refuseFmu("fmuOncePerProcess", "fmiResolver.oncePerProcess", "FMU " + description.modelName + " can run only once at a time (canBeInstantiatedOnlyOncePerProcess), but " +
                std::to_string(group.size()) + " nodes use it: " + joined(names, ", ") + ". Keep one of them.",
                {{"name", description.modelName}, {"count", std::to_string(group.size())}, {"nodes", joined(names, ", ")}});
        }
        for (auto& node : nodes->items) {
            auto* implementation = node.isObject() ? node.member("implementation") : nullptr;
            if (!isFmiImplementation(implementation) || fittedInUse(implementation)) continue;
            changed = true;
            auto located = *locate(*implementation, context, true);
            const auto description = describedOrRefused(modelDescriptionText(located, *implementation, context));
            if (located.kept && description.guid != implementation->member("fmuId")->text) {
                const auto& name = keptAttachment(*implementation, context)->name;
                refuseFmu("fmuAttachmentMismatch", "fmuPackage.attachmentMismatch", "The project's FMU " + name + " is not the FMU its node names.", {{"name", name}});
            }
            node.set("implementation", resolveFmiSource(*implementation, description, located, context));
        }
    }
    if (dropHostRequirements(document)) changed = true;
    return changed;
}

// ---- describeFmu -----------------------------------------------------------------------------------------------------------------

Value variableExtras(Value entry, const Variable& variable) {
    if (variable.start) entry.set("start", Value::ofNumber(*variable.start));
    if (variable.unit) entry.set("unit", Value::ofString(*variable.unit));
    if (variable.enumeration) entry.set("enumeration", Value::ofString(*variable.enumeration));
    if (variable.description) entry.set("description", Value::ofString(*variable.description));
    if (variable.minimum) entry.set("min", Value::ofNumber(*variable.minimum));
    if (variable.maximum) entry.set("max", Value::ofNumber(*variable.maximum));
    return entry;
}

Value recipeValueOf(const Recipe& recipe) {
    auto value = Value::object();
    value.set("name", Value::ofString(recipe.name));
    value.set("version", Value::ofNumber(recipe.version));
    if (recipe.konjugate) {
        auto options = Value::object();
        for (const auto* flavor : {"clang", "gcc", "msvc"}) options.set(flavor, stringArray(recipe.compilerOptions.at(flavor)));
        value.set("compilerOptions", std::move(options));
        return value;
    }
    value.set("definitions", stringArray(recipe.definitions));
    value.set("includeDirectories", stringArray(recipe.includeDirectories));
    value.set("libraries", stringArray(recipe.libraries));
    value.set("threads", Value::ofBoolean(recipe.threads));
    value.set("compiles", stringArray(recipe.compiles));
    value.set("compilerFlavors", stringArray(recipe.compilerFlavors));
    value.set("compilerReason", message("fmuBuild.openModelicaGnuC"));
    value.set("leavesOut", stringArray(recipe.leavesOut));
    return value;
}

Value buildSummary(const BuildInformation& build) {
    auto value = Value::object();
    value.set("from", Value::ofString(build.from));
    value.set("fmuInterface", Value::ofString(build.fmuInterface));
    value.set("modelIdentifier", optionalText(build.modelIdentifier));
    value.set("platform", Value::ofString(build.platform));
    value.set("sourceFileCount", Value::ofNumber(build.sourceFileCount));
    value.set("language", Value::ofString(build.language));
    if (build.exporter) {
        auto exporter = Value::object();
        exporter.set("id", Value::ofString(build.exporter->id));
        exporter.set("name", Value::ofString(build.exporter->name));
        exporter.set("version", Value::ofString(build.exporter->version));
        value.set("exporter", std::move(exporter));
    } else {
        value.set("exporter", Value());
    }
    if (build.recipe) value.set("recipe", recipeValueOf(*build.recipe));
    auto problems = Value::array();
    for (const auto& problem : build.problems) problems.items.push_back(problem);
    value.set("problems", std::move(problems));
    return value;
}

Value describedBinary(const ChosenBinary& chosen, const Description& description) {
    if (!chosen.found) return message("fmiBinary.cannotRun", {{"problem", chosen.problem}});
    if (chosen.standardName) return message("fmiBinary.runs", {{"path", Value::ofString(chosen.relativePath)}});
    return message("fmiBinary.runsOtherName", {{"path", Value::ofString(chosen.relativePath)}, {"version", Value::ofString(description.fmi3() ? "2.0" : "3.0")}});
}

Value coSimulationValue(const CoSimulationInfo& info) {
    auto value = Value::object();
    if (!info.fmi3 && info.fixedInternalStepSize) value.set("fixedInternalStepSize", Value::ofNumber(*info.fixedInternalStepSize));
    value.set("canHandleVariableCommunicationStepSize", Value::ofBoolean(info.canHandleVariableCommunicationStepSize));
    if (info.fmi3 && info.fixedInternalStepSize) value.set("fixedInternalStepSize", Value::ofNumber(*info.fixedInternalStepSize));
    value.set("canSerializeFMUState", Value::ofBoolean(info.canSerializeFMUState));
    value.set("canBeInstantiatedOnlyOncePerProcess", Value::ofBoolean(info.canBeInstantiatedOnlyOncePerProcess));
    value.set("needsExecutionTool", Value::ofBoolean(info.needsExecutionTool));
    return value;
}

// What the app's FMU cards show (src/fmiResolver.mjs describeInstalledFmuPorts before), its sentences as messages for the app to say.
Value describeFmu(const FmuFiles& files, const Description& description, const std::optional<std::string>& archiveSha256, const std::vector<std::string>& platforms, const FmuContext& context) {
    std::vector<const Variable*> inputVariables;
    std::vector<const Variable*> outputVariables;
    std::vector<std::string> inputNames;
    std::vector<std::string> outputNames;
    for (const auto& variable : description.variables) {
        if (variable.causality == "input" || variable.causality == "parameter") { inputVariables.push_back(&variable); inputNames.push_back(variable.name); }
        else if (variable.causality == "output") { outputVariables.push_back(&variable); outputNames.push_back(variable.name); }
    }
    const auto inputKeys = keyByVariableName(inputNames, false);
    const auto outputKeys = keyByVariableName(outputNames, true);
    const auto chosen = chooseFmuBinary(description, files);
    const auto kept = keptBuildFor(context, archiveSha256, false, std::nullopt);
    const std::optional<KeptBuild> built = kept && (!chosen.found || kept->preferred) ? kept : std::nullopt;
    const auto states = continuousStateKeys(description);

    auto result = Value::object();
    result.set("name", Value::ofString(description.modelName));
    result.set("fmiVersion", Value::ofString(description.fmiVersion));
    result.set("interfaces", stringArray(fmuInterfaces(description)));
    if (description.modelExchange) {
        auto modelExchange = Value::object();
        auto continuousStates = Value::array();
        for (const auto& state : states) {
            auto entry = Value::object();
            entry.set("key", Value::ofString(state.key));
            entry.set("name", Value::ofString(state.name));
            if (state.start) entry.set("start", Value::ofNumber(*state.start));
            if (state.unit) entry.set("unit", Value::ofString(*state.unit));
            if (state.description) entry.set("description", Value::ofString(*state.description));
            for (const auto* variable : outputVariables) {
                if (variable->valueReference == state.valueReference) { entry.set("outputKey", Value::ofString(outputKeys.get(variable->name))); break; }
            }
            continuousStates.items.push_back(std::move(entry));
        }
        modelExchange.set("continuousStates", std::move(continuousStates));
        modelExchange.set("numberOfEventIndicators", Value::ofNumber(description.modelExchange->numberOfEventIndicators));
        auto instantInputs = Value::object();
        for (const auto* variable : outputVariables) {
            if (std::any_of(states.begin(), states.end(), [&](const ContinuousState& state) { return state.valueReference == variable->valueReference; })) continue;
            std::optional<std::vector<std::string>> declared;
            if (const auto found = description.modelExchange->outputDependencies.find(variable->name); found != description.modelExchange->outputDependencies.end()) declared = found->second;
            auto inputs = Value::array();
            for (const auto* input : inputVariables) {
                if (input->causality == "input" && (!declared || std::find(declared->begin(), declared->end(), input->name) != declared->end())) {
                    inputs.items.push_back(Value::ofString(inputKeys.get(input->name)));
                }
            }
            instantInputs.set(outputKeys.get(variable->name), std::move(inputs));
        }
        modelExchange.set("instantInputs", std::move(instantInputs));
        result.set("modelExchange", std::move(modelExchange));
    }
    auto inputs = Value::array();
    for (const auto* variable : inputVariables) {
        auto entry = Value::object();
        entry.set("key", Value::ofString(inputKeys.get(variable->name)));
        entry.set("name", Value::ofString(variable->name));
        entry.set("causality", Value::ofString(variable->causality));
        entry.set("type", Value::ofString(variable->type));
        entry.set("variability", Value::ofString(variable->variability));
        inputs.items.push_back(variableExtras(std::move(entry), *variable));
    }
    result.set("inputs", std::move(inputs));
    auto outputs = Value::array();
    for (const auto* variable : outputVariables) {
        auto entry = Value::object();
        entry.set("key", Value::ofString(outputKeys.get(variable->name)));
        entry.set("name", Value::ofString(variable->name));
        entry.set("type", Value::ofString(variable->type));
        outputs.items.push_back(variableExtras(std::move(entry), *variable));
    }
    result.set("outputs", std::move(outputs));
    auto notExposed = Value::array();
    for (const auto& variable : description.notExposed) {
        auto entry = Value::object();
        entry.set("name", Value::ofString(variable.name));
        entry.set("causality", Value::ofString(variable.causality));
        entry.set("type", Value::ofString(variable.type));
        notExposed.items.push_back(std::move(entry));
    }
    result.set("notExposed", std::move(notExposed));
    if (!description.units.items.empty()) result.set("units", description.units);
    if (!description.enumerations.items.empty()) result.set("enumerations", description.enumerations);
    result.set("binary", built ? message(chosen.found ? "fmiResolver.runsBuildInPlace" : "fmiResolver.runsBuild", {{"library", Value::ofString(jsonText::stringOf(built->record.member("library")))}})
                               : describedBinary(chosen, description));

    auto about = Value::object();
    about.set("modelName", Value::ofString(description.modelName));
    about.set("fmiVersion", Value::ofString(description.fmiVersion));
    for (const auto* name : {"description", "author", "version", "copyright", "license", "generationTool", "generationDateAndTime", "defaultExperiment"}) {
        if (const auto* value = description.info(name)) about.set(name, *value);
    }
    if (description.coSimulation) about.set("coSimulation", coSimulationValue(*description.coSimulation));
    if (description.modelExchange) {
        const auto& modelExchange = *description.modelExchange;
        auto flags = Value::object();
        flags.set("needsCompletedIntegratorStep", Value::ofBoolean(modelExchange.needsCompletedIntegratorStep));
        flags.set("canGetAndSetFMUState", Value::ofBoolean(modelExchange.canGetAndSetFMUState));
        flags.set("canSerializeFMUState", Value::ofBoolean(modelExchange.canSerializeFMUState));
        flags.set("canBeInstantiatedOnlyOncePerProcess", Value::ofBoolean(modelExchange.canBeInstantiatedOnlyOncePerProcess));
        flags.set("providesDirectionalDerivatives", Value::ofBoolean(modelExchange.providesDirectionalDerivatives));
        flags.set("numberOfEventIndicators", Value::ofNumber(modelExchange.numberOfEventIndicators));
        about.set("modelExchange", std::move(flags));
    }
    about.set("canGetAndSetFMUState", Value::ofBoolean(description.canGetAndSetFMUState));
    about.set("platforms", stringArray(platforms));
    about.set("runsHere", Value::ofBoolean(chosen.found || built.has_value()));
    if (const auto build = buildInformationOf(files, description, std::string())) about.set("build", buildSummary(*build));
    if (built) {
        auto facts = Value::object();
        facts.set("banner", built->record.member("banner") ? *built->record.member("banner") : Value());
        facts.set("builtAt", built->record.member("builtAt") ? *built->record.member("builtAt") : Value());
        const auto* recipe = built->record.member("recipe");
        facts.set("recipe", recipe && recipe->isObject() && recipe->member("name") ? *recipe->member("name") : Value());
        about.set("built", std::move(facts));
    }
    about.set("hasOwnBinary", Value::ofBoolean(chosen.found));
    if (kept) about.set("buildKept", Value::ofBoolean(true));
    auto byInterface = Value::object();
    for (const auto& fmuInterface : fmuInterfaces(description)) {
        const auto own = chooseFmuBinary(description, files, interfaceModelIdentifier(description, fmuInterface));
        const auto build = buildInformationOf(files, description, fmuInterface);
        const std::optional<std::string> modelIdentifier = build && build->modelIdentifier ? build->modelIdentifier : interfaceModelIdentifier(description, fmuInterface);
        const bool runsHere = own.found || keptBuildFor(context, archiveSha256, false, std::optional<std::optional<std::string>>(modelIdentifier)).has_value();
        auto entry = Value::object();
        entry.set("runsHere", Value::ofBoolean(runsHere));
        entry.set("buildable", Value::ofBoolean(build && build->problems.empty()));
        byInterface.set(fmuInterface, std::move(entry));
    }
    about.set("byInterface", std::move(byInterface));
    if (archiveSha256) about.set("archiveSha256", Value::ofString(*archiveSha256));
    result.set("about", std::move(about));
    return result;
}

} // namespace

bool resolveFmus(Value& document, const FmuContext& context) { return resolveDocument(document, context); }

void resolveFmusCommand(int argc, char** argv) {
    const std::string usage = invokedName() + " resolveFmus <model.json | project.kjt> --output <file.json> [--library <dir>] [--cache <dir>] [--no-fmus] [--build-fmus]";
    std::string outputPath;
    FmuContext context;
    for (int index = 3; index < argc; ++index) {
        const std::string token = argv[index];
        if (token == "--output" && index + 1 < argc) outputPath = argv[++index];
        else if (token == "--no-fmus") context.noFmus = true;
        else if (token == "--build-fmus") context.buildFmus = true;
        else if (token.rfind("--", 0) == 0 && isFolderOption(token.substr(2)) && index + 1 < argc) ++index;
        else {
            std::cerr << "INVALID_USAGE: resolveFmus does not take " << token << ". Usage: " << usage << '\n';
            exitImmediately(64);
        }
    }
    if (argc < 3 || outputPath.empty()) {
        std::cerr << "INVALID_USAGE: Usage: " << usage << '\n';
        exitImmediately(64);
    }
    const auto folders = runFoldersFrom(argc, argv);
    context.library = folders.library;
    context.cache = folders.cache;
    context.toolchains = folders.toolchains;
    try {
        const auto path = pathOfUtf8(argv[2]);
        OpenedProject opened;
        std::string text;
        if (path.extension() == ".kjt") {
            const auto* password = std::getenv("KONJUGATE_PASSWORD");
            opened = openProject(path, password ? password : "");
            if (opened.chunked) {
                opened.json.clear();
                throw std::runtime_error("resolveFmus reads a model in one part.");
            }
            text = opened.json;
            context.attachments = &opened.attachments;
        } else {
            text = readBytes(path).value_or("");
        }
        auto document = jsonText::parse(text);
        resolveFmus(document, context);
        writeWhole(pathOfUtf8(outputPath), jsonText::stringify(document));
        exitImmediately(0);
    } catch (const CodedError& error) {
        const auto code = fmuRefusalCode(error.code());
        std::cerr << (code.empty() ? error.code() : code) << ": " << error.what() << '\n';
        if (std::getenv("KONJUGATE_APP_EVENTS") && std::string(std::getenv("KONJUGATE_APP_EVENTS")) == "json") {
            auto values = Value::object();
            for (const auto& argument : error.arguments().items) values.set(argument.name, Value::ofString(argument.text));
            auto refusal = Value::object();
            refusal.set("code", Value::ofString(error.code()));
            refusal.set("values", std::move(values));
            std::cerr << "PREPARATION_REFUSED " << jsonText::stringify(refusal) << '\n';
        }
        exitImmediately(3);
    } catch (const std::exception& error) {
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        exitImmediately(5);
    }
}

void describeFmuCommand(int argc, char** argv) {
    const std::string usage = invokedName() + " describeFmu <file.fmu | installed FMU folder> [--report <file.json>] [--library <dir>] [--cache <dir>]";
    if (argc < 3 || std::string(argv[2]).rfind("--", 0) == 0) {
        std::cerr << "INVALID_USAGE: Usage: " << usage << '\n';
        exitImmediately(64);
    }
    std::string reportPath;
    for (int index = 3; index < argc; ++index) {
        const std::string token = argv[index];
        if (token == "--report" && index + 1 < argc) reportPath = argv[++index];
        else if (token.rfind("--", 0) == 0 && isFolderOption(token.substr(2)) && index + 1 < argc) ++index;
        else {
            std::cerr << "INVALID_USAGE: describeFmu does not take " << token << ". Usage: " << usage << '\n';
            exitImmediately(64);
        }
    }
    const auto folders = runFoldersFrom(argc, argv);
    FmuContext context;
    context.library = folders.library;
    context.cache = folders.cache;
    context.toolchains = folders.toolchains;
    const auto write = [&](const std::string& text) {
        if (reportPath.empty()) { std::cout << text << '\n' << std::flush; return; }
        writeReport(pathOfUtf8(reportPath), text);
    };
    try {
        const auto path = pathOfUtf8(argv[2]);
        Value answer;
        // A path that is neither a folder nor an archive is an FMU not installed there (the app names installed FMUs by folder).
        if (std::error_code missing; !isDirectory(path) && path.extension() != ".fmu" && !std::filesystem::exists(path, missing)) {
            refuseFmu("fmuNotInstalled", "fmiResolver.notInstalledFolder", utf8OfPath(path) + " holds no installed FMU (no modelDescription.xml).", {{"path", utf8OfPath(path)}});
        }
        if (isDirectory(path)) {
            FmuFiles files{path};
            const auto xmlText = readBytes(path / "modelDescription.xml");
            if (!xmlText) refuseFmu("fmuNotInstalled", "fmiResolver.notInstalledFolder", utf8OfPath(path) + " holds no installed FMU (no modelDescription.xml).", {{"path", utf8OfPath(path)}});
            const auto description = describedOrRefused(*xmlText);
            std::vector<std::string> platforms;
            std::error_code error;
            for (std::filesystem::directory_iterator it(path / "binaries", error), end; !error && it != end; it.increment(error)) {
                if (it->is_directory(error)) platforms.push_back(utf8OfPath(it->path().filename()));
            }
            std::sort(platforms.begin(), platforms.end());
            answer = describeFmu(files, description, installedArchiveSha256(path), platforms, context);
        } else {
            const auto archive = readBytes(path);
            if (!archive) refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", "Could not read " + utf8OfPath(path) + ".", {{"name", utf8OfPath(path)}, {"reason", "not found"}});
            std::vector<zip::Entry> entries;
            try {
                entries = zip::readArchive(*archive);
            } catch (const zip::ZipError& error) {
                refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", utf8OfPath(path) + " is not an FMU archive Konjugate reads: " + error.what(),
                    {{"name", utf8OfPath(path)}, {"reason", error.what()}});
            }
            FmuFiles files;
            files.entries = &entries;
            const auto xmlText = files.read("modelDescription.xml");
            if (!xmlText) refuseFmu("fmuArchiveInvalid", "fmuPackage.archiveInvalid", utf8OfPath(path) + " has no modelDescription.xml.", {{"name", utf8OfPath(path)}, {"reason", "no modelDescription.xml"}});
            const auto description = describedOrRefused(*xmlText);
            std::set<std::string> platforms;
            for (const auto& entry : entries) {
                if (entry.name.rfind("binaries/", 0) != 0) continue;
                const auto slash = entry.name.find('/', 9);
                if (slash != std::string::npos && slash > 9) platforms.insert(entry.name.substr(9, slash - 9));
            }
            answer = describeFmu(files, description, sha256Hex(*archive), std::vector<std::string>(platforms.begin(), platforms.end()), context);
        }
        write(jsonText::stringify(answer));
        exitImmediately(0);
    } catch (const CodedError& error) {
        const auto code = fmuRefusalCode(error.code());
        std::cerr << (code.empty() ? error.code() : code) << ": " << error.what() << '\n';
        if (!reportPath.empty()) {
            auto values = Value::object();
            for (const auto& argument : error.arguments().items) values.set(argument.name, Value::ofString(argument.text));
            auto report = Value::object();
            report.set("code", Value::ofString(code.empty() ? error.code() : code));
            report.set("message", Value::ofString(error.what()));
            report.set("values", std::move(values));
            try { writeReport(pathOfUtf8(reportPath), jsonText::stringify(report)); } catch (const std::exception&) {}
        }
        exitImmediately(3);
    } catch (const std::exception& error) {
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        exitImmediately(5);
    }
}

void buildFmuCommand(int argc, char** argv) {
    const std::string usage = invokedName() + " buildFmu <installed FMU folder> [--interface coSimulation|modelExchange] [--compiler <C compiler>] [--rebuild] [--prefer] "
        "[--confirmed] [--timeout <seconds>] [--progress] [--report <file.json>] [--library <dir>] [--toolchains <dir>] [--cache <dir>]";
    if (argc < 3 || std::string(argv[2]).rfind("--", 0) == 0) {
        std::cerr << "INVALID_USAGE: Usage: " << usage << '\n';
        exitImmediately(64);
    }
    std::string reportPath;
    std::string fmuInterface;
    BuildRequest request;
    request.confirmed = false;
    bool progress = false;
    bool stopOnInputEnd = false;
    for (int index = 3; index < argc; ++index) {
        const std::string token = argv[index];
        const bool hasValue = index + 1 < argc;
        if (token == "--report" && hasValue) reportPath = argv[++index];
        else if (token == "--interface" && hasValue && (std::string(argv[index + 1]) == "coSimulation" || std::string(argv[index + 1]) == "modelExchange")) fmuInterface = argv[++index];
        else if (token == "--compiler" && hasValue) request.compiler = argv[++index];
        else if (token == "--rebuild") request.force = true;
        else if (token == "--prefer") request.prefer = true;
        else if (token == "--confirmed") request.confirmed = true;
        else if (token == "--timeout" && hasValue) {
            const std::string given = argv[++index];
            char* end = nullptr;
            const long seconds = std::strtol(given.c_str(), &end, 10);
            if (given.empty() || *end != '\0' || seconds < 1 || seconds > 86400) {
                std::cerr << "INVALID_USAGE: buildFmu --timeout takes a whole number of seconds from 1 to 86400. Usage: " << usage << '\n';
                exitImmediately(64);
            }
            request.timeoutSeconds = static_cast<int>(seconds);
        }
        else if (token == "--progress") progress = true;
        else if (token == "--stop-on-stdin-end") stopOnInputEnd = true;
        else if (token.rfind("--", 0) == 0 && isFolderOption(token.substr(2)) && hasValue) ++index;
        else {
            std::cerr << "INVALID_USAGE: buildFmu does not take " << token << ". Usage: " << usage << '\n';
            exitImmediately(64);
        }
    }
    const auto folders = runFoldersFrom(argc, argv);
    FmuContext context;
    context.library = folders.library;
    context.cache = folders.cache;
    context.toolchains = folders.toolchains;
    // Asked to stop (the app's Cancel): its standard input ended. The build stops before its next step.
    static std::atomic<bool> stop{false};
    if (stopOnInputEnd) {
        std::thread([] {
            char buffer[256];
            while (std::fread(buffer, 1, sizeof buffer, stdin) > 0) {}
            stop = true;
        }).detach();
        request.cancelled = [] { return stop.load(); };
    }
    if (progress) {
        request.onStep = [](std::size_t index, std::size_t count, const std::string& what) {
            std::cout << "step " << (index + 1) << " of " << count << ": " << what << '\n' << std::flush;
        };
    }
    const auto write = [&](const Value& report) {
        const auto text = jsonText::stringify(report);
        if (reportPath.empty()) { std::cout << text << '\n' << std::flush; return; }
        writeReport(pathOfUtf8(reportPath), text);
    };
    std::string name;
    try {
        const auto root = normalAbsolute(pathOfUtf8(argv[2]));
        const auto xmlText = readBytes(root / "modelDescription.xml");
        if (!isDirectory(root) || !xmlText) refuseFmu("fmuNotInstalled", "fmiResolver.notInstalledFolder", utf8OfPath(root) + " holds no installed FMU (no modelDescription.xml).", {{"path", utf8OfPath(root)}});
        const auto description = describedOrRefused(*xmlText);
        name = description.modelName;
        if (progress) std::cout << "building: " << name << '\n' << std::flush;
        // An FMU installed in the library keeps its builds beside it, as the app keeps them; any other, in the cache.
        request.builds = !context.library.empty() && strictlyInside(root, normalAbsolute(context.library / "fmus")) ? normalAbsolute(context.library / "fmuBuilds") : cacheRoot(context) / "fmuBuilds";
        const auto outcome = buildFromSources(context, root, description, installedArchiveSha256(root), fmuInterface, request);
        auto report = Value::object();
        report.set("status", Value::ofString(outcome.status));
        report.set("name", Value::ofString(name));
        if (outcome.status == "built" || outcome.status == "cached") {
            report.set("record", outcome.record);
            report.set("libraryPath", Value::ofString(utf8OfPath(outcome.libraryPath)));
            report.set("notes", outcome.notes);
            if (!reportPath.empty()) std::cerr << (outcome.status == "built" ? "Built " : "Already built: ") << utf8OfPath(outcome.libraryPath) << '\n';
        } else if (outcome.status == "confirm") {
            report.set("summary", outcome.summary);
            std::cerr << name << " has not been built on this computer before. Building it runs its code's compiler; run again with --confirmed to build it.\n";
        }
        write(report);
        exitImmediately(0);
    } catch (const BuildFailure& failure) {
        const auto first = failure.first.empty() ? std::string("The compiler stopped without saying why.") : failure.first;
        std::cerr << "FMU_BUILD_FAILED: Konjugate could not build " << name << ": " << first << '\n';
        auto report = Value::object();
        report.set("status", Value::ofString("failed"));
        report.set("name", Value::ofString(name));
        report.set("code", Value::ofString("FMU_BUILD_FAILED"));
        report.set("message", Value::ofString(failure.first));
        report.set("log", Value::ofString(failure.log));
        try { write(report); } catch (const std::exception&) {}
        exitImmediately(3);
    } catch (const CodedError& error) {
        const auto code = fmuRefusalCode(error.code());
        std::cerr << (code.empty() ? error.code() : code) << ": " << error.what() << '\n';
        auto values = Value::object();
        for (const auto& argument : error.arguments().items) values.set(argument.name, Value::ofString(argument.text));
        auto report = Value::object();
        report.set("status", Value::ofString("refused"));
        report.set("name", Value::ofString(name));
        report.set("code", Value::ofString(code.empty() ? error.code() : code));
        report.set("message", Value::ofString(error.what()));
        report.set("values", std::move(values));
        try { write(report); } catch (const std::exception&) {}
        exitImmediately(3);
    } catch (const std::exception& error) {
        std::cerr << "ENGINE_FAILURE: " << error.what() << '\n';
        exitImmediately(5);
    }
}

#endif

}
