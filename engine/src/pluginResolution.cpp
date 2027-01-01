/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "pluginResolution.hpp"
#include "messageArguments.hpp"

#include <algorithm>
#include <cctype>
#include <fstream>
#include <iterator>
#include <optional>
#include <regex>
#include <sstream>
#include <system_error>
#include <utility>
#include <vector>

namespace konjugate {

namespace {

using jsonText::Value;

std::filesystem::path pathOfUtf8(const std::string& text) { return std::filesystem::path(std::u8string(text.begin(), text.end())); }
std::string utf8OfPath(const std::filesystem::path& path) {
    const auto text = path.u8string();
    return std::string(text.begin(), text.end());
}

// Its English (src/locales/en/extensions.json, packages.plugin.*: the app's words, which the app's catalog says again in the person's
// language as engine.failure.<code>) and its values.
[[noreturn]] void refuse(const std::string& code, const std::string& message, MessageArguments arguments = {}) {
    throw CodedError(code, message, std::move(arguments));
}

bool matches(const Value* value, const std::regex& pattern) { return value && value->isString() && std::regex_match(value->text, pattern); }

const std::regex& pluginIdPattern() {
    static const std::regex pattern(R"(^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)+$)");
    return pattern;
}
const std::regex& pluginVersionPattern() {
    static const std::regex pattern(R"(^[0-9A-Za-z][0-9A-Za-z.+-]*$)");
    return pattern;
}

std::optional<std::string> readText(const std::filesystem::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) return std::nullopt;
    return std::string((std::istreambuf_iterator<char>(stream)), std::istreambuf_iterator<char>());
}

bool pathExists(const std::filesystem::path& path) {
    std::error_code error;
    return std::filesystem::exists(path, error) && !error;
}

// Whether `path` is inside `root` (both absolute and normal), as path.resolve(...).startsWith(root + sep) checks.
bool inside(const std::filesystem::path& path, const std::filesystem::path& root) {
    auto pathIterator = path.begin();
    for (auto rootIterator = root.begin(); rootIterator != root.end(); ++rootIterator, ++pathIterator) {
        if (rootIterator->empty()) continue;
        if (pathIterator == path.end() || *pathIterator != *rootIterator) return false;
    }
    return pathIterator != path.end() && !pathIterator->empty();
}

// ---- The library's own records -------------------------------------------------------------------------------------------------------

// extensionState.json (src/extensionStateStore.mjs): the packageKeys switched off, when the file is one of its version.
std::vector<std::string> disabledKeys(const std::filesystem::path& library) {
    std::vector<std::string> keys;
    const auto text = readText(library / "extensionState.json");
    if (!text) return keys;
    try {
        const auto state = jsonText::parse(*text);
        const auto* version = state.member("version");
        const auto* disabled = state.member("disabled");
        if (!version || !version->isNumber() || version->number != 1 || !disabled || !disabled->isArray()) return keys;
        for (const auto& key : disabled->items) {
            if (!key.isString()) return {};
            keys.push_back(key.text);
        }
    } catch (const std::exception&) {
    }
    return keys;
}

// A version as src/versionCompare.mjs reads it: dot-separated numbers, a pre-release after a hyphen, a build after a plus.
struct ParsedVersion {
    std::vector<double> numbers;
    std::vector<std::string> prerelease;
};

std::optional<ParsedVersion> parsedVersion(const std::string& given, bool threeParts) {
    static const std::regex pattern(R"(^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$)");
    std::smatch match;
    const auto text = jsonText::trim(given);
    if (!std::regex_match(text, match, pattern)) return std::nullopt;
    ParsedVersion version;
    std::stringstream numbers(match[1].str());
    for (std::string part; std::getline(numbers, part, '.');) version.numbers.push_back(std::stod(part));
    if (threeParts && version.numbers.size() != 3) return std::nullopt;
    if (match[2].matched) {
        std::stringstream parts(match[2].str());
        for (std::string part; std::getline(parts, part, '.');) version.prerelease.push_back(part);
    }
    return version;
}

bool numeric(const std::string& text) { return !text.empty() && std::all_of(text.begin(), text.end(), [](unsigned char c) { return std::isdigit(c); }); }

// compareVersions(a, b, { threeParts: true }): -1, 0 or 1, or nothing when either is unreadable.
std::optional<int> compareVersions(const std::string& left, const std::string& right) {
    const auto a = parsedVersion(left, true);
    const auto b = parsedVersion(right, true);
    if (!a || !b) return std::nullopt;
    for (std::size_t index = 0; index < std::max(a->numbers.size(), b->numbers.size()); ++index) {
        const double one = index < a->numbers.size() ? a->numbers[index] : 0;
        const double other = index < b->numbers.size() ? b->numbers[index] : 0;
        if (one != other) return one < other ? -1 : 1;
    }
    const auto& x = a->prerelease;
    const auto& y = b->prerelease;
    if (x.empty() || y.empty()) return x.size() == y.size() ? 0 : (!x.empty() ? -1 : 1);
    for (std::size_t index = 0; index < std::min(x.size(), y.size()); ++index) {
        const bool xNumeric = numeric(x[index]), yNumeric = numeric(y[index]);
        if (xNumeric && yNumeric) {
            if (std::stod(x[index]) != std::stod(y[index])) return std::stod(x[index]) < std::stod(y[index]) ? -1 : 1;
        } else if (xNumeric != yNumeric) {
            return xNumeric ? -1 : 1;
        } else if (x[index] != y[index]) {
            return x[index] < y[index] ? -1 : 1;
        }
    }
    return x.size() == y.size() ? 0 : (x.size() < y.size() ? -1 : 1);
}

// The Konjugate an installed plugin needs, when it needs a newer one than this (src/main.mjs incompatiblePackages, packageCompatibility):
// its package.json's minimumKonjugateVersion.
std::optional<std::string> newerKonjugateNeeded(const std::filesystem::path& pluginRoot, const std::string& running) {
    if (running.empty()) return std::nullopt;
    const auto text = readText(pluginRoot / "package.json");
    if (!text) return std::nullopt;
    try {
        const auto manifest = jsonText::parse(*text);
        static const std::regex threeNumbers(R"(^\d+\.\d+\.\d+$)");
        const auto* required = manifest.member("minimumKonjugateVersion");
        if (!matches(required, threeNumbers)) return std::nullopt;
        if (compareVersions(required->text, running) == 1) return required->text;
    } catch (const std::exception&) {
    }
    return std::nullopt;
}

// ---- A node program's settings (src/nodeProgramSettings.mjs) --------------------------------------------------------------------------

bool isPathSetting(const Value& declaration) {
    const auto* kind = declaration.member("kind");
    return kind && kind->isString() && (kind->text == "file" || kind->text == "folder");
}

bool isSettingLink(const Value* value) {
    if (!value || !value->isObject()) return false;
    const auto* path = value->member("path");
    const auto* relativePath = value->member("relativePath");
    return (path && path->isString()) || (relativePath && relativePath->isString());
}

std::string keyOf(const Value& declaration) { return jsonText::stringOf(declaration.member("key")); }

// settingValues: each declared setting's value, or its default, in the declarations' order.
Value settingValues(const Value* declarations, const Value* values) {
    auto given = Value::object();
    if (!declarations || !declarations->isArray()) return given;
    for (const auto& declaration : declarations->items) {
        const auto key = keyOf(declaration);
        const Value* value = values && values->isObject() ? values->member(key) : nullptr;
        if (value && value->kind != Value::Kind::null && !(value->isString() && value->text.empty())) given.set(key, *value);
        else if (const auto* fallback = declaration.member("default")) given.set(key, *fallback);
    }
    return given;
}

std::string settingText(const Value* value) {
    if (isSettingLink(value)) {
        const auto* path = value->member("path");
        if (path && path->kind != Value::Kind::null) return jsonText::stringOf(path);
        const auto* relativePath = value->member("relativePath");
        return relativePath && relativePath->kind != Value::Kind::null ? jsonText::stringOf(relativePath) : std::string();
    }
    return !value || value->kind == Value::Kind::null ? std::string() : jsonText::stringOf(value);
}

// Where a file or folder setting is: from the project's folder first, then its absolute path; nothing when neither is there.
std::optional<std::string> settingPath(const Value* value, const Value& declaration, const std::filesystem::path& projectDirectory) {
    std::vector<std::filesystem::path> candidates;
    if (isSettingLink(value)) {
        const auto* relativePath = value->member("relativePath");
        if (!projectDirectory.empty() && relativePath && relativePath->isString() && !relativePath->text.empty()) {
            auto candidate = projectDirectory;
            std::stringstream parts(relativePath->text);
            for (std::string part; std::getline(parts, part, '/');) candidate /= pathOfUtf8(part);
            candidates.push_back(candidate.lexically_normal());
        }
        const auto* path = value->member("path");
        if (path && path->isString() && pathOfUtf8(path->text).is_absolute()) candidates.push_back(pathOfUtf8(path->text));
    } else if (value && value->isString() && !value->text.empty()) {
        const auto given = pathOfUtf8(value->text);
        candidates.push_back(given.is_absolute() || projectDirectory.empty() ? given : (projectDirectory / given).lexically_normal());
    }
    const bool folder = jsonText::stringOf(declaration.member("kind")) == "folder";
    for (const auto& candidate : candidates) {
        std::error_code error;
        const auto status = std::filesystem::status(candidate, error);
        if (error) continue;
        if (folder ? std::filesystem::is_directory(status) : std::filesystem::is_regular_file(status)) return utf8OfPath(candidate);
    }
    return std::nullopt;
}

Value resolveNodeSettings(const Value& implementation, const Value& contribution, const std::string& node, const std::filesystem::path& projectDirectory) {
    const auto* declarations = contribution.member("settings");
    auto given = settingValues(declarations, implementation.member("settings"));
    if (!declarations || !declarations->isArray()) return given;
    for (const auto& declaration : declarations->items) {
        if ((jsonText::truthy(declaration.member("required")) || isPathSetting(declaration)) && !given.has(keyOf(declaration))) {
            refuse("pluginSettingMissing", node + " needs " + jsonText::stringOf(declaration.member("label")) + ". Set it on the node's card before running this model.",
                MessageArguments().text("node", node).text("setting", jsonText::stringOf(declaration.member("label"))));
        }
    }
    for (const auto& declaration : declarations->items) {
        if (!isPathSetting(declaration)) continue;
        const auto key = keyOf(declaration);
        const auto found = settingPath(given.member(key), declaration, projectDirectory);
        if (!found) {
            const bool folder = jsonText::stringOf(declaration.member("kind")) == "folder";
            const auto label = jsonText::stringOf(declaration.member("label"));
            const auto path = settingText(given.member(key));
            refuse("pluginSettingNotFound", node + ": the " + (folder ? "folder" : "file") + " for " + label + " was not found (" + path + "). Choose it again on the node's card.",
                MessageArguments().variant(folder ? "folder" : "file").text("node", node).text("setting", label).text("path", path));
        }
        given.set(key, Value::ofString(*found));
    }
    return given;
}

// ---- One reference ----------------------------------------------------------------------------------------------------------------------

struct Owner {
    bool node = false;
    const Value* nodeValue = nullptr;
};

bool safeRelativePath(const Value* value) {
    if (!value || !value->isString() || value->text.empty() || value->text.front() == '/' || value->text.find('\\') != std::string::npos) return false;
    std::stringstream parts(value->text);
    for (std::string part; std::getline(parts, part, '/');) if (part == ".." || part == ".") return false;
    return true;
}

Value resolveReference(const Value& implementation, const Owner& owner, const PluginLibrary& library, const std::vector<std::string>& disabled) {
    if (library.directory.empty()) refuse("pluginDirectoryMissing", "Plugin execution requires an installed plugin directory.");
    const auto* pluginIdValue = implementation.member("pluginId");
    const auto* versionValue = implementation.member("pluginVersion");
    if (!matches(pluginIdValue, pluginIdPattern()) || !matches(versionValue, pluginVersionPattern())) {
        refuse("pluginReferenceInvalid", "A plugin implementation requires pluginId and pluginVersion.");
    }
    const auto& pluginId = pluginIdValue->text;
    const auto& version = versionValue->text;
    const auto key = "plugin:" + pluginId + ":" + version;
    if (std::find(disabled.begin(), disabled.end(), key) != disabled.end()) {
        refuse("pluginDisabled", "Plugin " + pluginId + " is disabled. Enable it from Extensions before running this model.", MessageArguments().text("plugin", pluginId));
    }
    const auto plugins = (library.directory / "plugins").lexically_normal();
    const auto pluginRoot = (plugins / pathOfUtf8(pluginId) / pathOfUtf8(version)).lexically_normal();
    if (!inside(pluginRoot, plugins)) refuse("pluginReferenceInvalid", "The plugin reference path is unsafe.");
    if (const auto required = newerKonjugateNeeded(pluginRoot, library.konjugateVersion)) {
        refuse("pluginIncompatible", "Plugin " + pluginId + " " + version + " needs Konjugate " + *required + " or later; this is Konjugate " + library.konjugateVersion +
            ". Update or reinstall it from Extensions before running this model.",
            MessageArguments().text("plugin", pluginId).text("version", version).text("required", *required).text("running", library.konjugateVersion));
    }
    if (!pathExists(pluginRoot / "plugin.json")) {
        refuse("pluginNotInstalled", "Plugin " + pluginId + " " + version + " is not installed. Install it from Extensions before running this model.",
            MessageArguments().text("plugin", pluginId).text("version", version));
    }
    Value manifest;
    try {
        const auto text = readText(pluginRoot / "plugin.json");
        if (!text) throw std::runtime_error("it cannot be read");
        manifest = jsonText::parse(*text);
    } catch (const std::exception& error) {
        refuse("pluginManifestInvalid", "Could not read plugin " + pluginId + " manifest: " + error.what());
    }
    const auto* apiVersion = manifest.member("apiVersion");
    if (jsonText::stringOf(manifest.member("pluginId")) != pluginId || !manifest.member("pluginId")->isString() || !manifest.member("version") ||
        !manifest.member("version")->isString() || manifest.member("version")->text != version || !apiVersion || !apiVersion->isNumber() || apiVersion->number != 1) {
        refuse("pluginReferenceInvalid", "The installed plugin identity or API version does not match the model reference.");
    }
    const Value* contribution = nullptr;
    if (const auto* contributes = manifest.member("contributes"); contributes && contributes->isArray()) {
        for (const auto& item : contributes->items) {
            const auto* providerId = item.isObject() ? item.member("providerId") : nullptr;
            if (item.isObject() && jsonText::strictlyEqual(providerId, implementation.member("providerId"))) { contribution = &item; break; }
        }
    }
    const auto runtime = contribution ? jsonText::stringOf(contribution->member("runtime")) : std::string();
    const auto* contributionApi = contribution ? contribution->member("apiVersion") : nullptr;
    const bool nodeProvider = contribution && jsonText::stringOf(contribution->member("providerKind")) == "computationalNode" &&
        contribution->member("providerKind")->isString();
    if (!contribution || !contribution->member("runtime") || !contribution->member("runtime")->isString() || (runtime != "cpp" && runtime != "python") ||
        !contributionApi || !contributionApi->isNumber() || contributionApi->number != 1 || owner.node != nodeProvider) {
        refuse("pluginProviderMissing", "Plugin " + pluginId + " does not provide the requested provider.", MessageArguments().text("plugin", pluginId));
    }
    const auto* entry = contribution->member("entry");
    if (!safeRelativePath(entry)) refuse("pluginManifestInvalid", "Plugin entry must be a safe relative path.");
    auto sourcePath = pluginRoot;
    {
        std::stringstream parts(entry->text);
        for (std::string part; std::getline(parts, part, '/');) if (!part.empty()) sourcePath /= pathOfUtf8(part);
        sourcePath = sourcePath.lexically_normal();
    }
    if (!inside(sourcePath, pluginRoot)) refuse("pluginManifestInvalid", "The plugin entry path is unsafe.");
    if (!pathExists(sourcePath)) refuse("pluginEntryMissing", "Plugin provider entry is missing: " + entry->text + ".", MessageArguments().text("entry", entry->text));

    auto resolved = implementation;
    resolved.set("kind", Value::ofString(runtime));
    resolved.set("providerApiVersion", *contributionApi);
    resolved.set("source", Value::ofString(utf8OfPath(sourcePath)));
    resolved.set("sourceIsEntryPath", Value::ofBoolean(true));
    resolved.erase("textSettings");
    if (owner.node) {
        const auto node = owner.nodeValue && owner.nodeValue->member("name") && owner.nodeValue->member("name")->kind != Value::Kind::null
            ? jsonText::stringOf(owner.nodeValue->member("name")) : std::string();
        auto settings = resolveNodeSettings(implementation, *contribution, node, library.projectDirectory);
        if (!settings.members.empty()) resolved.set("settings", settings);
        else resolved.erase("settings");
        auto textSettings = Value::array();
        if (const auto* declarations = contribution->member("settings"); declarations && declarations->isArray()) {
            for (const auto& declaration : declarations->items) {
                const auto key = keyOf(declaration);
                const auto* value = settings.member(key);
                if (!value) continue;
                const auto kind = jsonText::stringOf(declaration.member("kind"));
                if (kind == "text" || kind == "file" || kind == "folder" || (kind == "choice" && value->isString())) textSettings.items.push_back(Value::ofString(key));
            }
        }
        if (!textSettings.items.empty()) resolved.set("textSettings", std::move(textSettings));
    }
    return resolved;
}

bool isPluginReference(const Value* implementation) {
    const auto* kind = implementation && implementation->isObject() ? implementation->member("kind") : nullptr;
    return kind && kind->isString() && kind->text == "plugin";
}

bool fittedInUse(const Value* implementation) {
    const auto* fitted = implementation && implementation->isObject() ? implementation->member("fitted") : nullptr;
    const auto* use = fitted && fitted->isObject() ? fitted->member("use") : nullptr;
    return use && use->isString() && use->text == "fitted";
}

bool neededReference(const Value* implementation) { return isPluginReference(implementation) && !fittedInUse(implementation); }

}

bool mayNeedPluginResolution(std::string_view json) {
    // A plugin reference ("kind":"plugin") or a mark a model gave itself ("sourceIsEntryPath"), each a string after a quote, found in one pass
    // by the letter after the quote (a search for each in turn stops at every quote, a model's commonest character); or an escape, which
    // could spell one.
    if (json.find("\\u") != std::string_view::npos) return true;
    const auto follows = [&](std::size_t at, std::string_view name) { return json.compare(at, name.size(), name) == 0; };
    for (auto at = json.find('"'); at != std::string_view::npos && at + 1 < json.size(); at = json.find('"', at + 1)) {
        const char next = json[at + 1];
        if ((next == 'p' && follows(at + 1, "plugin\"")) || (next == 's' && follows(at + 1, "sourceIsEntryPath\""))) return true;
    }
    return false;
}

const std::vector<std::string_view>& pluginResolutionNames() {
    static const std::vector<std::string_view> names{"plugin\"", "sourceIsEntryPath\""};
    return names;
}

bool resolvePlugins(Value& document, const PluginLibrary& library) {
    if (!document.isObject()) return false;
    bool changed = false;
    std::optional<std::vector<std::string>> disabled;
    // src/pluginReferences.mjs implementationsOf: a node's own program, its source terms, relationships and relationship arrays' definitions.
    const auto visit = [&](Value& holder, const Owner& owner) {
        auto* implementation = holder.isObject() ? holder.member("implementation") : nullptr;
        if (!implementation) return;
        if (implementation->isObject() && implementation->has("sourceIsEntryPath") && !neededReference(implementation)) {
            implementation->erase("sourceIsEntryPath");
            changed = true;
        }
        if (!neededReference(implementation)) return;
        changed = true;
        if (!disabled) disabled = disabledKeys(library.directory);
        auto resolved = resolveReference(*implementation, owner, library, *disabled);
        holder.set("implementation", std::move(resolved));
    };
    if (auto* nodes = document.member("nodes"); nodes && nodes->isArray()) {
        for (auto& node : nodes->items) {
            if (!node.isObject()) continue;
            if (const auto* own = node.member("implementation"); own && jsonText::truthy(own)) visit(node, {true, &node});
            if (auto* terms = node.member("sourceTerms"); terms && terms->isArray()) {
                for (auto& term : terms->items) visit(term, {false, &node});
            }
        }
    }
    if (auto* edges = document.member("edges"); edges && edges->isArray()) {
        for (auto& edge : edges->items) visit(edge, {});
    }
    if (auto* arrays = document.member("relationshipArrays"); arrays && arrays->isArray()) {
        for (auto& array : arrays->items) {
            if (!array.isObject()) continue;
            if (auto* definition = array.member("definition"); definition && jsonText::truthy(definition)) visit(*definition, {});
        }
    }
    return changed;
}

std::string pluginRefusalCode(const std::string& code) {
    if (code.rfind("plugin", 0) != 0 || code.size() <= 6 || !std::isupper(static_cast<unsigned char>(code[6]))) return {};
    std::string upper;
    for (const char character : code) {
        if (std::isupper(static_cast<unsigned char>(character)) && !upper.empty()) upper += '_';
        upper += static_cast<char>(std::toupper(static_cast<unsigned char>(character)));
    }
    return upper;
}

std::string pluginRefusalJson(const MessageCode& error) {
    auto values = Value::object();
    for (const auto& argument : error.arguments().items) values.set(argument.name, Value::ofString(argument.text));
    auto object = Value::object();
    object.set("code", Value::ofString(error.code()));
    object.set("values", std::move(values));
    return jsonText::stringify(object);
}

}
