/* Copyright © 2027 Zenin Easa Panthakkalakath */

// `konjugate cat` (include/projectCat.hpp): the port of the app's src/projectCat.mjs and of what it read a file with (src/projectFile.mjs
// inspectProjectFile and decodeProjectBundle, src/projectFileForms.mjs decodeChunkedModelSection), step for step, so what it prints, and
// what it says of a file it cannot print, is the app's to the byte. The document is read with jsonText, as JSON.parse reads it; what the app
// took from the container's header with Number(), truthiness and property reads is taken the same way here, and Node's gunzip is followed
// where it differs from zlib's defaults (members after the first, trailing zeros). tests/engine/projectCatParity.mjs compares the two.

#include "projectCat.hpp"
#include "commandLine.hpp"
#include "jsonText.hpp"
#include "konjugate/processExit.hpp"
#include "projectContainer.hpp"

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <csignal>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <vector>
#include <zlib.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#else
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace konjugate {
namespace {

using jsonText::Value;

// What the app's reader said of a file it could not read as a project (a ProjectFileError's English, or a TypeError's), printed after
// `Could not read or decode "<file>": `.
struct Unreadable {
    std::string message;
};

[[noreturn]] void unreadable(std::string message) { throw Unreadable{std::move(message)}; }

// src/projectFile.mjs and src/projectSize.mjs.
constexpr std::size_t fixedHeaderLength = 10;
constexpr std::size_t maximumHeaderLength = 64 * 1024;
constexpr std::size_t maximumOutputLength = 1024ULL * 1024ULL * 1024ULL;
// The longest string V8 makes: a model text longer than this was too large for the app.
constexpr std::size_t maximumTextLength = (1ULL << 29) - 24;
constexpr unsigned char gzipFlag = 1;
constexpr unsigned char encryptedFlag = 2;
constexpr std::size_t maximumPublicNoticeLength = 300;

// src/projectRequirements.mjs knownProjectRequirements (tests/engine/projectCatParity.mjs checks the two lists are the same).
const std::vector<std::string_view> knownProjectRequirements{
    "fmuStartValues", "fmuAttachments", "bindingTransforms", "settlingNodePrograms", "resets", "resetCrossings", "rootPortSignals",
    "relationshipArrays", "chunkedModel", "equalityTolerance", "fittedParts", "fmiModelExchange", "algebraicStates", "solvedSettlingRings"};
constexpr std::string_view chunkedModelRequirement = "chunkedModel";
// src/projectFileForms.mjs chunkedArrayFields, the kinds a chunk may be besides the core.
const std::vector<std::string_view> chunkKinds{"core", "nodes", "edges", "relationshipArrays", "subsystemDefinitions", "resultComponents"};

// src/projectCat.mjs.
const std::vector<std::string_view> headerFieldOrder{"format", "version", "requires", "metadata", "ownership", "copyright",
    "activeRunConfigurationId", "component", "resultComponents", "addonData", "tuningSetup", "twin", "python"};
const std::vector<std::string_view> entityListOrder{"nodes", "edges", "relationshipArrays", "sharedParameters", "runConfigurations",
    "subsystems", "subsystemDefinitions", "edgeGroups", "scenarios"};

bool listed(const std::vector<std::string_view>& list, std::string_view name) { return std::find(list.begin(), list.end(), name) != list.end(); }

// ---- The app's messages (src/locales/en/app.json, as englishText formats them) ---------------------------------------------------------

// {value, number} in English: the digits grouped by thousands.
std::string englishNumber(double value) {
    auto digits = jsonText::numberText(value);
    if (digits.find_first_not_of("-0123456789") != std::string::npos) return digits;
    const bool negative = !digits.empty() && digits.front() == '-';
    if (negative) digits.erase(0, 1);
    std::string grouped;
    for (std::size_t index = 0; index < digits.size(); ++index) {
        if (index && (digits.size() - index) % 3 == 0) grouped += ',';
        grouped += digits[index];
    }
    return (negative ? "-" : "") + grouped;
}

double megabytes(double length) { return std::ceil(length / 1e6); }

const std::string notProjectFile = "This is not a Konjugate project file.";
const std::string headerDamaged = "The project header is damaged.";
const std::string unsupportedCompression = "The project uses an unsupported compression method.";
const std::string sectionsDamaged = "The project payload sections are damaged.";
const std::string payloadDamaged = "The project payload is damaged.";
const std::string notDocument = "This is not a supported Konjugate project document.";
const std::string noArrays = "The project must contain node and relationship arrays.";
std::string unsupportedVersion(int version) { return "Konjugate project version " + std::to_string(version) + " is not supported."; }
// The app's sentence, whose apostrophe its message format reads as a quote and leaves out.
std::string attachmentDamaged(const std::string& attachment) { return "The projects attachment " + attachment + " is damaged."; }
std::string tooLargeToOpen(double length) {
    return "This project is too large to open in this version of Konjugate: its model is " + englishNumber(megabytes(length)) +
        " MB of text, and this version reads at most " + englishNumber(megabytes(static_cast<double>(maximumTextLength))) + " MB.";
}
std::string tooLargeToOpenOver(std::size_t limit) {
    return "This project is too large to open in this version of Konjugate: its model is more than " + englishNumber(megabytes(static_cast<double>(limit))) +
        " MB of text, the most this version reads.";
}
std::string unknownRequirement(const std::string& feature) {
    return "This project needs \u201c" + feature + "\u201d, which this version of Konjugate does not know. Open it in a newer version of Konjugate.";
}

// ---- JavaScript's reading of a value ------------------------------------------------------------------------------------------------------

// Number(text) (ECMA-262 StringToNumber): white space trimmed as String.prototype.trim trims it.
double numberOfString(const std::string& given) {
    const auto text = jsonText::trim(given);
    if (text.empty()) return 0;
    const auto nan = std::nan("");
    if (text == "Infinity" || text == "+Infinity") return INFINITY;
    if (text == "-Infinity") return -INFINITY;
    if (text.size() > 2 && text[0] == '0' && std::string_view("xXoObB").find(text[1]) != std::string_view::npos) {
        const int base = (text[1] == 'x' || text[1] == 'X') ? 16 : (text[1] == 'o' || text[1] == 'O') ? 8 : 2;
        double value = 0;
        for (std::size_t index = 2; index < text.size(); ++index) {
            const char character = text[index];
            int digit = -1;
            if (character >= '0' && character <= '9') digit = character - '0';
            else if (character >= 'a' && character <= 'f') digit = character - 'a' + 10;
            else if (character >= 'A' && character <= 'F') digit = character - 'A' + 10;
            if (digit < 0 || digit >= base) return nan;
            value = value * base + digit;
        }
        return value;
    }
    // StrDecimalLiteral: [+-] (digits [. [digits]] | . digits) [(e|E) [+-] digits].
    std::size_t at = 0;
    if (text[at] == '+' || text[at] == '-') ++at;
    const auto digitsFrom = [&](std::size_t from) { std::size_t end = from; while (end < text.size() && text[end] >= '0' && text[end] <= '9') ++end; return end; };
    const auto whole = digitsFrom(at);
    std::size_t end = whole;
    bool anyDigits = whole > at;
    if (end < text.size() && text[end] == '.') {
        const auto fraction = digitsFrom(end + 1);
        anyDigits = anyDigits || fraction > end + 1;
        end = fraction;
    }
    if (!anyDigits) return nan;
    if (end < text.size() && (text[end] == 'e' || text[end] == 'E')) {
        std::size_t exponent = end + 1;
        if (exponent < text.size() && (text[exponent] == '+' || text[exponent] == '-')) ++exponent;
        const auto exponentEnd = digitsFrom(exponent);
        if (exponentEnd == exponent) return nan;
        end = exponentEnd;
    }
    if (end != text.size()) return nan;
    return std::strtod(text.c_str(), nullptr);
}

// Number(value), `value` null for undefined.
double numberOf(const Value* value) {
    if (!value) return std::nan("");
    switch (value->kind) {
    case Value::Kind::null: return 0;
    case Value::Kind::boolean: return value->boolean ? 1 : 0;
    case Value::Kind::number: return value->number;
    case Value::Kind::string: return numberOfString(value->text);
    case Value::Kind::array: return numberOfString(jsonText::stringOf(value));
    case Value::Kind::object: return std::nan("");
    }
    return std::nan("");
}

bool isSafeInteger(double value) { return std::isfinite(value) && std::trunc(value) == value && std::fabs(value) <= 9007199254740991.0; }

// value?.[name] for a value JSON.parse made: an object's member; a string's or an array's length for "length"; else undefined (null).
// Property reads the app made without ?. on null throw its TypeError, said as the app said it.
std::optional<Value> propertyOf(const Value* value, std::string_view name, bool optionalChain) {
    if (!value) return std::nullopt;
    if (value->kind == Value::Kind::null) {
        if (optionalChain) return std::nullopt;
        unreadable("Cannot read properties of null (reading '" + std::string(name) + "')");
    }
    if (value->isObject()) {
        if (const auto* member = value->member(name)) return *member;
        return std::nullopt;
    }
    if (name == "length" && value->isString()) return Value::ofNumber(static_cast<double>(jsonText::utf16Length(value->text)));
    if (name == "length" && value->isArray()) return Value::ofNumber(static_cast<double>(value->items.size()));
    return std::nullopt;
}

double numberOfProperty(const Value* value, std::string_view name, bool optionalChain) {
    const auto property = propertyOf(value, name, optionalChain);
    return numberOf(property ? &*property : nullptr);
}

// ---- Canonical JSON (src/relationshipArrays.mjs canonicalJson) ------------------------------------------------------------------------

// A WTF-8 string as the UTF-16 code units a JavaScript string holds.
std::u16string utf16Of(std::string_view text) {
    std::u16string units;
    units.reserve(text.size());
    for (std::size_t index = 0; index < text.size();) {
        const auto byte = static_cast<unsigned char>(text[index]);
        char32_t code = byte;
        std::size_t length = 1;
        if (byte >= 0xf0) { code = byte & 0x07; length = 4; }
        else if (byte >= 0xe0) { code = byte & 0x0f; length = 3; }
        else if (byte >= 0xc0) { code = byte & 0x1f; length = 2; }
        for (std::size_t next = 1; next < length && index + next < text.size(); ++next) code = (code << 6) | (static_cast<unsigned char>(text[index + next]) & 0x3f);
        index += length;
        if (code >= 0x10000) {
            code -= 0x10000;
            units.push_back(static_cast<char16_t>(0xd800 + (code >> 10)));
            units.push_back(static_cast<char16_t>(0xdc00 + (code & 0x3ff)));
        } else {
            units.push_back(static_cast<char16_t>(code));
        }
    }
    return units;
}

bool isAscii(std::string_view text) {
    return std::all_of(text.begin(), text.end(), [](char character) { return static_cast<unsigned char>(character) < 0x80; });
}

// a < b ? -1 : a > b ? 1 : 0 for two strings, compared by UTF-16 code units as JavaScript compares them.
int compareCodeUnits(std::string_view left, std::string_view right) {
    if (isAscii(left) && isAscii(right)) return left.compare(right) < 0 ? -1 : left.compare(right) > 0 ? 1 : 0;
    const auto a = utf16Of(left);
    const auto b = utf16Of(right);
    return a < b ? -1 : a > b ? 1 : 0;
}

void appendCanonical(std::string& out, const Value& value) {
    if (value.isArray()) {
        out += '[';
        for (std::size_t index = 0; index < value.items.size(); ++index) {
            if (index) out += ',';
            appendCanonical(out, value.items[index]);
        }
        out += ']';
        return;
    }
    if (value.isObject()) {
        std::vector<const std::pair<std::string, Value>*> members;
        members.reserve(value.members.size());
        for (const auto& member : value.members) members.push_back(&member);
        std::sort(members.begin(), members.end(), [](const auto* left, const auto* right) { return compareCodeUnits(left->first, right->first) < 0; });
        out += '{';
        for (std::size_t index = 0; index < members.size(); ++index) {
            if (index) out += ',';
            out += jsonText::quoted(members[index]->first);
            out += ':';
            appendCanonical(out, members[index]->second);
        }
        out += '}';
        return;
    }
    out += jsonText::stringify(value);
}

std::string canonicalJson(const Value& value) {
    std::string out;
    appendCanonical(out, value);
    return out;
}

// ---- The file's header (src/projectFile.mjs parseHeader and inspectProjectFile) ------------------------------------------------------

struct Header {
    unsigned char version = 0;
    unsigned char flags = 0;
    Value metadata;
    std::size_t payloadStart = 0;
};

Header parseHeader(std::string_view bytes) {
    if (bytes.size() < fixedHeaderLength || bytes.substr(0, 4) != "KJTF") unreadable(notProjectFile);
    Header header;
    header.version = static_cast<unsigned char>(bytes[4]);
    if (header.version != 1 && header.version != 2) unreadable(unsupportedVersion(header.version));
    header.flags = static_cast<unsigned char>(bytes[5]);
    const std::size_t headerLength = (static_cast<std::size_t>(static_cast<unsigned char>(bytes[6])) << 24) |
        (static_cast<std::size_t>(static_cast<unsigned char>(bytes[7])) << 16) | (static_cast<std::size_t>(static_cast<unsigned char>(bytes[8])) << 8) |
        static_cast<unsigned char>(bytes[9]);
    if (headerLength > maximumHeaderLength || fixedHeaderLength + headerLength > bytes.size()) unreadable(headerDamaged);
    try {
        header.metadata = jsonText::parse(bytes.substr(fixedHeaderLength, headerLength));
    } catch (const std::exception&) {
        unreadable(headerDamaged);
    }
    header.payloadStart = fixedHeaderLength + headerLength;
    return header;
}

// The readable header of an encrypted project: { encrypted, format, publicNotice?, version }, canonical.
std::string inspectionLine(const Header& header) {
    auto inspection = Value::object();
    inspection.set("format", Value::ofString("kjt"));
    inspection.set("encrypted", Value::ofBoolean(true));
    inspection.set("version", Value::ofNumber(header.version));
    // src/ownership.mjs normalizePublicNotice: a string with more than white space, trimmed, its first 300 UTF-16 code units.
    const auto notice = propertyOf(&header.metadata, "publicNotice", true);
    if (notice && notice->isString()) {
        const auto trimmed = jsonText::trim(notice->text);
        if (!trimmed.empty()) inspection.set("publicNotice", Value::ofString(jsonText::utf16Prefix(trimmed, maximumPublicNoticeLength)));
    }
    return canonicalJson(inspection);
}

// ---- Node's gunzip, with the app's output limit --------------------------------------------------------------------------------------

std::string gunzipped(std::string_view input) {
    z_stream stream{};
    if (inflateInit2(&stream, 16 + MAX_WBITS) != Z_OK) unreadable(payloadDamaged);
    stream.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(input.data()));
    stream.avail_in = static_cast<uInt>(std::min<std::size_t>(input.size(), 1U << 30));
    std::size_t remaining = input.size() - stream.avail_in;
    std::string output;
    std::vector<char> buffer(1 << 18);
    int outcome = Z_OK;
    for (;;) {
        if (stream.avail_in == 0 && remaining > 0) {
            const auto next = std::min<std::size_t>(remaining, 1U << 30);
            stream.avail_in = static_cast<uInt>(next);
            remaining -= next;
        }
        stream.next_out = reinterpret_cast<Bytef*>(buffer.data());
        stream.avail_out = static_cast<uInt>(buffer.size());
        outcome = inflate(&stream, Z_NO_FLUSH);
        output.append(buffer.data(), buffer.size() - stream.avail_out);
        if (output.size() > maximumOutputLength) {
            inflateEnd(&stream);
            unreadable(tooLargeToOpenOver(maximumOutputLength));
        }
        if (outcome == Z_STREAM_END) {
            // Node's gunzip reads a member after the first as more of the text, and stops at a zero byte after one, taken as padding.
            if ((stream.avail_in > 0 || remaining > 0) && (stream.avail_in == 0 || *stream.next_in != 0)) {
                if (stream.avail_in == 0) continue;
                inflateReset(&stream);
                continue;
            }
            break;
        }
        if (outcome == Z_OK) continue;
        if (outcome == Z_BUF_ERROR && stream.avail_out == 0) continue;
        inflateEnd(&stream);
        unreadable(payloadDamaged);
    }
    inflateEnd(&stream);
    return output;
}

// ---- The model (src/projectFile.mjs decodeProjectBundle, src/projectFileForms.mjs decodeChunkedModelSection) ----------------------

// The first thing `requires` names that this version does not know, as text (src/projectRequirements.mjs unknownProjectRequirement).
std::optional<std::string> unknownProjectRequirement(const Value& document) {
    const auto* required = document.isObject() ? document.member("requires") : nullptr;
    if (!required || !required->isArray()) return std::nullopt;
    for (const auto& entry : required->items) {
        if (entry.isString() && listed(knownProjectRequirements, entry.text)) continue;
        return entry.isString() ? entry.text : jsonText::stringify(entry);
    }
    return std::nullopt;
}

// JSON.parse(new TextDecoder('utf-8').decode(bytes)): the decoder takes off a byte order mark.
Value parsedChunk(std::string_view bytes) {
    if (bytes.size() >= 3 && bytes.substr(0, 3) == "\xEF\xBB\xBF") bytes.remove_prefix(3);
    return jsonText::parse(bytes);
}

Value chunkedDocument(std::string_view section, const Value& metadata) {
    const double preludeLength = numberOfProperty(&metadata, "modelPreludeLength", false);
    const auto* chunks = metadata.member("modelChunks");
    if (!isSafeInteger(preludeLength) || preludeLength <= 0 || !chunks || !chunks->isArray() || chunks->items.empty()) unreadable(sectionsDamaged);
    double chunkTotal = 0;
    std::vector<std::size_t> lengths;
    for (std::size_t index = 0; index < chunks->items.size(); ++index) {
        const auto& entry = chunks->items[index];
        const auto* kind = entry.isObject() ? entry.member("kind") : nullptr;
        const auto* sha256 = entry.isObject() ? entry.member("sha256") : nullptr;
        const double length = numberOfProperty(&entry, "length", true);
        if (!entry.isObject() || !kind || !kind->isString() || kind->text.empty() || (index == 0) != (kind->text == "core") || !isSafeInteger(length) ||
            length <= 0 || !sha256 || !sha256->isString()) {
            unreadable(sectionsDamaged);
        }
        chunkTotal += length;
        lengths.push_back(static_cast<std::size_t>(length));
    }
    if (preludeLength + 1 + chunkTotal != static_cast<double>(section.size())) unreadable(sectionsDamaged);
    const auto prelude = static_cast<std::size_t>(preludeLength);
    if (section[prelude] != 0) unreadable(payloadDamaged);

    // Inflated and parsed; too long a text to be one string is said as too large, anything else as damaged.
    const auto parseGzipJson = [](std::string_view slice) {
        const auto inflated = gunzipped(slice);
        if (inflated.size() > maximumTextLength) unreadable(tooLargeToOpen(static_cast<double>(inflated.size())));
        try {
            return parsedChunk(inflated);
        } catch (const std::exception&) {
            unreadable(payloadDamaged);
        }
    };
    const auto preludeDocument = parseGzipJson(section.substr(0, prelude));
    if (!preludeDocument.isObject()) unreadable(payloadDamaged);
    if (const auto unknown = unknownProjectRequirement(preludeDocument)) unreadable(unknownRequirement(*unknown));
    for (const auto& entry : chunks->items) if (!listed(chunkKinds, entry.member("kind")->text)) unreadable(sectionsDamaged);

    // Every chunk's SHA-256 checked before any is inflated.
    std::size_t offset = prelude + 1;
    std::vector<std::string_view> slices;
    for (std::size_t index = 0; index < chunks->items.size(); ++index) {
        const auto slice = section.substr(offset, lengths[index]);
        offset += lengths[index];
        if (sha256Hex(slice) != chunks->items[index].member("sha256")->text) unreadable(payloadDamaged);
        slices.push_back(slice);
    }
    Value document;
    for (std::size_t index = 0; index < slices.size(); ++index) {
        auto value = parseGzipJson(slices[index]);
        const auto& kind = chunks->items[index].member("kind")->text;
        if (kind == "core") {
            if (!value.isObject()) unreadable(payloadDamaged);
            document = std::move(value);
            continue;
        }
        if (!value.isArray()) unreadable(payloadDamaged);
        // document[kind] made an array when it is not one (in its place, or last), and the chunk's items added to it.
        auto* target = document.member(kind);
        if (!target || !target->isArray()) {
            document.set(kind, Value::array());
            target = document.member(kind);
        }
        for (auto& item : value.items) target->items.push_back(std::move(item));
    }

    // A requirement the prelude names besides chunkedModel, kept: document.requires = [...new Set([...existing, ...extra])].
    std::vector<Value> extra;
    if (const auto* required = preludeDocument.member("requires"); required && required->isArray()) {
        for (const auto& entry : required->items) if (!(entry.isString() && entry.text == chunkedModelRequirement)) extra.push_back(entry);
    }
    if (!extra.empty()) {
        std::vector<Value> combined;
        if (const auto* existing = document.member("requires"); existing && existing->isArray()) combined = existing->items;
        combined.insert(combined.end(), extra.begin(), extra.end());
        // A Set keeps the first of equal primitives (SameValueZero); objects and arrays are each their own.
        const auto sameValueZero = [](const Value& left, const Value& right) {
            if (left.kind != right.kind || left.isObject() || left.isArray()) return false;
            if (left.isNumber()) return left.number == right.number || (std::isnan(left.number) && std::isnan(right.number));
            return jsonText::strictlyEqual(&left, &right);
        };
        auto requires_ = Value::array();
        for (auto& entry : combined) {
            if (std::any_of(requires_.items.begin(), requires_.items.end(), [&](const Value& kept) { return sameValueZero(kept, entry); })) continue;
            requires_.items.push_back(std::move(entry));
        }
        document.set("requires", std::move(requires_));
    }
    return document;
}

// The project's document, as the app's cat read it: null when it is encrypted (its header is printed instead).
std::optional<Value> projectDocument(std::string_view bytes, const Header& header) {
    if (header.flags & encryptedFlag) return std::nullopt;
    const auto& metadata = header.metadata;
    if (!(header.flags & gzipFlag)) unreadable(unsupportedCompression);
    const auto compression = propertyOf(&metadata, "compression", false);
    if (!compression || !compression->isString() || compression->text != "gzip") unreadable(unsupportedCompression);
    const auto payload = bytes.substr(header.payloadStart);
    const auto givenModelLength = propertyOf(&metadata, "modelPayloadLength", false);
    const double modelLength = givenModelLength ? numberOf(&*givenModelLength) : static_cast<double>(payload.size());
    // The result sections: resultSections when it is a list with any, else one of resultPayloadLength when that is truthy.
    std::vector<double> sectionLengths;
    const auto sections = propertyOf(&metadata, "resultSections", false);
    if (sections && sections->isArray() && !sections->items.empty()) {
        for (const auto& section : sections->items) sectionLengths.push_back(numberOfProperty(&section, "length", false));
    } else if (const auto single = propertyOf(&metadata, "resultPayloadLength", false); single && jsonText::truthy(&*single)) {
        sectionLengths.push_back(numberOf(&*single));
    }
    const auto attachmentsGiven = propertyOf(&metadata, "attachments", false);
    const std::vector<Value> attachments = attachmentsGiven && attachmentsGiven->isArray() ? attachmentsGiven->items : std::vector<Value>{};
    std::vector<double> attachmentLengths;
    for (const auto& entry : attachments) attachmentLengths.push_back(numberOfProperty(&entry, "length", true));
    double total = modelLength;
    bool valid = isSafeInteger(modelLength) && modelLength > 0;
    for (const auto length : sectionLengths) { valid = valid && isSafeInteger(length) && length >= 0; total += length; }
    for (const auto length : attachmentLengths) { valid = valid && isSafeInteger(length) && length >= 0; total += length; }
    if (!valid || total != static_cast<double>(payload.size())) unreadable(sectionsDamaged);
    // Each attachment checked against its SHA-256.
    double attachmentOffset = modelLength;
    for (const auto length : sectionLengths) attachmentOffset += length;
    for (std::size_t index = 0; index < attachments.size(); ++index) {
        const auto& entry = attachments[index];
        const auto slice = payload.substr(static_cast<std::size_t>(attachmentOffset), static_cast<std::size_t>(attachmentLengths[index]));
        attachmentOffset += attachmentLengths[index];
        const auto sha256 = propertyOf(&entry, "sha256", false);
        if (!sha256 || !sha256->isString() || sha256Hex(slice) != sha256->text) {
            const auto name = propertyOf(&entry, "name", true);
            unreadable(attachmentDamaged(name && jsonText::truthy(&*name) ? jsonText::stringOf(&*name) : std::to_string(index + 1)));
        }
    }
    const auto model = payload.substr(0, static_cast<std::size_t>(modelLength));
    // A chunked model (form 3): its header names its chunks.
    if (metadata.isObject() && (metadata.has("modelChunks") || metadata.has("modelPreludeLength"))) return chunkedDocument(model, metadata);
    const auto inflated = gunzipped(model);
    if (inflated.size() > maximumTextLength) unreadable(tooLargeToOpen(static_cast<double>(inflated.size())));
    try {
        return jsonText::parse(inflated);
    } catch (const std::exception& error) {
        // The app said V8's own words for text JSON.parse refuses; the empty text's are these.
        const auto text = jsonText::trim(inflated);
        unreadable(text.empty() ? std::string("Unexpected end of JSON input") : std::string(error.what()));
    }
}

// ---- Printing (src/projectCat.mjs projectCatLines) ----------------------------------------------------------------------------------

// entity?.id: an object's id, else undefined (null).
const Value* idOf(const Value& entity) { return entity.isObject() ? entity.member("id") : nullptr; }

int idRank(const Value* id) {
    if (id && id->isNumber() && !std::isnan(id->number)) return 0;
    if (id && id->isString()) return 1;
    return 2;
}

void appendProjectLines(std::string& out, const Value& document) {
    std::vector<std::string_view> headerKeys;
    std::vector<std::string_view> nonEmptyLists;
    for (const auto& [key, value] : document.members) {
        if (listed(entityListOrder, key) && value.isArray() && !value.items.empty()) nonEmptyLists.push_back(key);
        else headerKeys.push_back(key);
    }
    std::vector<std::string_view> orderedHeaderKeys;
    for (const auto key : headerFieldOrder) if (listed(headerKeys, key)) orderedHeaderKeys.push_back(key);
    std::vector<std::string_view> unknownKeys;
    for (const auto key : headerKeys) if (!listed(headerFieldOrder, key)) unknownKeys.push_back(key);
    std::stable_sort(unknownKeys.begin(), unknownKeys.end(), [](std::string_view left, std::string_view right) { return compareCodeUnits(left, right) < 0; });
    orderedHeaderKeys.insert(orderedHeaderKeys.end(), unknownKeys.begin(), unknownKeys.end());
    for (const auto key : orderedHeaderKeys) {
        out += '{';
        out += jsonText::quoted(key);
        out += ':';
        appendCanonical(out, *document.member(key));
        out += "}\n";
    }

    std::vector<std::string_view> orderedListKeys;
    for (const auto key : entityListOrder) if (listed(nonEmptyLists, key)) orderedListKeys.push_back(key);
    for (const auto key : orderedListKeys) {
        auto ids = Value::array();
        for (const auto& entity : document.member(key)->items) {
            const auto* id = idOf(entity);
            ids.items.push_back(id ? *id : Value{});
        }
        out += "{\"order\":{";
        out += jsonText::quoted(key);
        out += ':';
        appendCanonical(out, ids);
        out += "}}\n";
    }
    for (const auto key : orderedListKeys) {
        const auto& items = document.member(key)->items;
        // Sorted by id (numbers by value, then strings by code units, then the rest by their canonical JSON), ties by the whole entity's.
        struct Entry {
            const Value* entity;
            const Value* id;
            int rank;
            mutable std::optional<std::string> idKey;
            mutable std::optional<std::string> whole;
        };
        std::vector<Entry> entries;
        entries.reserve(items.size());
        for (const auto& entity : items) entries.push_back({&entity, idOf(entity), idRank(idOf(entity)), std::nullopt, std::nullopt});
        const auto compare = [](const Entry& a, const Entry& b) {
            if (a.rank != b.rank) return a.rank - b.rank;
            int byId = 0;
            if (a.rank == 0) byId = a.id->number < b.id->number ? -1 : a.id->number > b.id->number ? 1 : 0;
            else if (a.rank == 1) byId = compareCodeUnits(a.id->text, b.id->text);
            else {
                if (!a.idKey) a.idKey = a.id ? canonicalJson(*a.id) : std::string("undefined");
                if (!b.idKey) b.idKey = b.id ? canonicalJson(*b.id) : std::string("undefined");
                byId = compareCodeUnits(*a.idKey, *b.idKey);
            }
            if (byId != 0) return byId;
            if (!a.whole) a.whole = canonicalJson(*a.entity);
            if (!b.whole) b.whole = canonicalJson(*b.entity);
            return compareCodeUnits(*a.whole, *b.whole);
        };
        std::stable_sort(entries.begin(), entries.end(), [&](const Entry& a, const Entry& b) { return compare(a, b) < 0; });
        const std::string prefix = "{" + jsonText::quoted(key) + ":";
        for (const auto& entry : entries) {
            out += prefix;
            if (entry.whole) out += *entry.whole;
            else appendCanonical(out, *entry.entity);
            out += "}\n";
        }
    }
}

// ---- Output ------------------------------------------------------------------------------------------------------------------------

// Text as Node writes a JavaScript string in UTF-8: a lone surrogate as U+FFFD.
std::string wellFormed(std::string_view text) {
    std::string out;
    out.reserve(text.size());
    for (std::size_t index = 0; index < text.size(); ++index) {
        const auto byte = static_cast<unsigned char>(text[index]);
        if (byte == 0xed && index + 2 < text.size() && static_cast<unsigned char>(text[index + 1]) >= 0xa0) {
            out += "\xEF\xBF\xBD";
            index += 2;
            continue;
        }
        out += text[index];
    }
    return out;
}

// Standard output written whole; a reader that stopped reading (git, a pager) is not a failure.
[[noreturn]] void printAndExit(const std::string& text) {
    std::size_t written = 0;
    while (written < text.size()) {
#ifdef _WIN32
        const auto count = std::fwrite(text.data() + written, 1, text.size() - written, stdout);
        if (count == 0) break;
        written += count;
#else
        const auto count = ::write(STDOUT_FILENO, text.data() + written, text.size() - written);
        if (count < 0 && errno == EINTR) continue;
        if (count == 0) errno = EIO; // nothing written and no error said: not a stale errno's
        if (count <= 0) break;
        written += static_cast<std::size_t>(count);
#endif
    }
#ifdef _WIN32
    if (written == text.size() && std::fflush(stdout) == 0) exitImmediately(0);
#else
    if (written == text.size()) exitImmediately(0);
#endif
    if (errno == EPIPE) exitImmediately(0);
    std::cerr << "Could not write output: " << std::strerror(errno) << std::endl;
    exitImmediately(5);
}

// A file the app could not read as a project: said on standard error and, as the one line printed, on standard output.
[[noreturn]] void printUnreadable(const std::string& message) {
    // String(message).replace(/[\r\n]+/g, ' ').trim()
    std::string line;
    for (std::size_t index = 0; index < message.size(); ++index) {
        if (message[index] == '\r' || message[index] == '\n') {
            while (index + 1 < message.size() && (message[index + 1] == '\r' || message[index + 1] == '\n')) ++index;
            line += ' ';
        } else {
            line += message[index];
        }
    }
    line = wellFormed(jsonText::trim(line)) + "\n";
    std::cerr << line << std::flush;
    printAndExit(line);
}

// The file's bytes, or the reason it cannot be read, in Node's words (`ENOENT: no such file or directory, open '<file>'`).
std::optional<std::string> readBytes(const std::string& path, std::string& bytes) {
#ifdef _WIN32
    std::ifstream stream(std::filesystem::path(std::u8string(path.begin(), path.end())), std::ios::binary);
    if (!stream) return std::string(std::strerror(errno)) + ", open '" + path + "'";
    bytes.assign(std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>());
    if (stream.bad()) return std::string("EISDIR: illegal operation on a directory, read");
    return std::nullopt;
#else
    const auto named = [](int error) -> std::string {
        switch (error) {
        case ENOENT: return "ENOENT: no such file or directory";
        case EACCES: return "EACCES: permission denied";
        case ENOTDIR: return "ENOTDIR: not a directory";
        case ELOOP: return "ELOOP: too many symbolic links encountered";
        case ENAMETOOLONG: return "ENAMETOOLONG: name too long";
        case EISDIR: return "EISDIR: illegal operation on a directory";
        default: return std::strerror(error);
        }
    };
    const int file = ::open(path.c_str(), O_RDONLY | O_CLOEXEC);
    if (file < 0) return named(errno) + ", open '" + path + "'";
    struct stat status{};
    if (::fstat(file, &status) == 0 && S_ISDIR(status.st_mode)) {
        ::close(file);
        return named(EISDIR) + ", read";
    }
    // Reserved up to 1 GiB: a sparse file's size is no promise of what reading it gives.
    if (::fstat(file, &status) == 0 && status.st_size > 0) bytes.reserve(static_cast<std::size_t>(std::min<long long>(status.st_size, 1LL << 30)));
    std::vector<char> buffer(1 << 20);
    for (;;) {
        const auto count = ::read(file, buffer.data(), buffer.size());
        if (count < 0 && errno == EINTR) continue;
        if (count < 0) {
            const int error = errno;
            ::close(file);
            return named(error) + ", read";
        }
        if (count == 0) break;
        bytes.append(buffer.data(), static_cast<std::size_t>(count));
    }
    ::close(file);
    return std::nullopt;
#endif
}

}  // namespace

void catCommand(int argc, char** argv) {
#ifndef _WIN32
    std::signal(SIGPIPE, SIG_IGN);
#else
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    const std::string usage = invokedName() + " cat <project.kjt>";
    if (argc != 3) {
        std::cerr << "INVALID_USAGE: " << (argc < 3 ? std::string("cat needs a project.") : "cat takes one project, not \"" + std::string(argv[3]) + "\" as well.")
                  << " Usage: " << usage << std::endl;
        exitImmediately(64);
    }
    const std::string path = argv[2];
    std::string bytes;
    if (const auto failure = readBytes(path, bytes)) {
        std::cerr << "INPUT_NOT_FOUND: " << wellFormed("Could not read or decode \"" + path + "\": " + *failure) << std::endl;
        exitImmediately(3);
    }
    const auto said = [&](const std::string& message) { return "Could not read or decode \"" + path + "\": " + message; };
    Header header;
    try {
        header = parseHeader(bytes);
    } catch (const Unreadable& failure) {
        printUnreadable(said(failure.message));
    }
    // Git runs textconv without a terminal and must never show an encrypted model: its readable header alone.
    if (header.flags & encryptedFlag) printAndExit(inspectionLine(header) + "\n");
    std::optional<Value> document;
    try {
        document = projectDocument(bytes, header);
    } catch (const Unreadable& failure) {
        printUnreadable(said(failure.message));
    }
    std::string{}.swap(bytes);
    const auto* format = document->isObject() ? document->member("format") : nullptr;
    const auto* version = document->isObject() ? document->member("version") : nullptr;
    if (!format || !format->isString() || format->text != "konjugate" || !version || !version->isNumber() || version->number != 1) printUnreadable(notDocument);
    const auto* nodes = document->member("nodes");
    const auto* edges = document->member("edges");
    if (!nodes || !nodes->isArray() || !edges || !edges->isArray()) printUnreadable(noArrays);
    if (const auto unknown = unknownProjectRequirement(*document)) printUnreadable(unknownRequirement(*unknown));
    std::string out;
    appendProjectLines(out, *document);
    printAndExit(out);
}

}  // namespace konjugate
