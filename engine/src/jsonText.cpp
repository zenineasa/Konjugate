/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "jsonText.hpp"
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iterator>
#include <optional>
#include <stdexcept>
#include <unordered_map>

namespace konjugate::jsonText {
namespace {

void appendCodePoint(std::string& out, std::uint32_t codePoint) {
    if (codePoint < 0x80) {
        out += static_cast<char>(codePoint);
    } else if (codePoint < 0x800) {
        out += static_cast<char>(0xC0 | (codePoint >> 6));
        out += static_cast<char>(0x80 | (codePoint & 0x3F));
    } else if (codePoint < 0x10000) {
        out += static_cast<char>(0xE0 | (codePoint >> 12));
        out += static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (codePoint & 0x3F));
    } else {
        out += static_cast<char>(0xF0 | (codePoint >> 18));
        out += static_cast<char>(0x80 | ((codePoint >> 12) & 0x3F));
        out += static_cast<char>(0x80 | ((codePoint >> 6) & 0x3F));
        out += static_cast<char>(0x80 | (codePoint & 0x3F));
    }
}

// The text as Buffer.toString('utf8') reads it: each sequence that is not UTF-8 is one U+FFFD (the WHATWG decoder's maximal subparts).
// Text that is UTF-8 already is returned as it is.
std::string asDecodedUtf8(std::string_view bytes) {
    std::string out;
    bool replaced = false;
    std::size_t needed = 0, seen = 0;
    std::uint32_t codePoint = 0;
    unsigned lower = 0x80, upper = 0xBF;
    std::size_t sequenceStart = 0;
    for (std::size_t index = 0; index < bytes.size(); ++index) {
        const auto byte = static_cast<unsigned char>(bytes[index]);
        if (needed == 0) {
            sequenceStart = index;
            if (byte <= 0x7F) {
                out += static_cast<char>(byte);
            } else if (byte >= 0xC2 && byte <= 0xDF) {
                needed = 1;
                codePoint = byte & 0x1F;
            } else if (byte >= 0xE0 && byte <= 0xEF) {
                if (byte == 0xE0) lower = 0xA0;
                if (byte == 0xED) upper = 0x9F;
                needed = 2;
                codePoint = byte & 0x0F;
            } else if (byte >= 0xF0 && byte <= 0xF4) {
                if (byte == 0xF0) lower = 0x90;
                if (byte == 0xF4) upper = 0x8F;
                needed = 3;
                codePoint = byte & 0x07;
            } else {
                appendCodePoint(out, 0xFFFD);
                replaced = true;
            }
            continue;
        }
        if (byte < lower || byte > upper) {
            needed = seen = 0;
            codePoint = 0;
            lower = 0x80;
            upper = 0xBF;
            appendCodePoint(out, 0xFFFD);
            replaced = true;
            --index;
            continue;
        }
        lower = 0x80;
        upper = 0xBF;
        codePoint = (codePoint << 6) | (byte & 0x3F);
        if (++seen == needed) {
            out.append(bytes.substr(sequenceStart, index + 1 - sequenceStart));
            needed = seen = 0;
            codePoint = 0;
        }
    }
    if (needed) {
        appendCodePoint(out, 0xFFFD);
        replaced = true;
    }
    if (!replaced) return std::string(bytes);
    return out;
}

// Whether the bytes are UTF-8 as the WHATWG decoder reads it (asDecodedUtf8 would return them as they are), checked without copying them:
// a model's text is ASCII almost throughout, with a unit's degree sign or a name's letter here and there, so eight bytes are looked at at once.
bool isUtf8(std::string_view bytes) {
    const auto* data = reinterpret_cast<const unsigned char*>(bytes.data());
    const std::size_t size = bytes.size();
    std::size_t index = 0;
    while (index < size) {
        while (index + 8 <= size) {
            std::uint64_t word;
            std::memcpy(&word, data + index, 8);
            if (word & 0x8080808080808080ULL) break;
            index += 8;
        }
        if (index >= size) break;
        const auto byte = data[index];
        if (byte < 0x80) { ++index; continue; }
        std::size_t needed;
        unsigned lower = 0x80, upper = 0xBF;
        if (byte >= 0xC2 && byte <= 0xDF) {
            needed = 1;
        } else if (byte >= 0xE0 && byte <= 0xEF) {
            needed = 2;
            if (byte == 0xE0) lower = 0xA0;
            if (byte == 0xED) upper = 0x9F;
        } else if (byte >= 0xF0 && byte <= 0xF4) {
            needed = 3;
            if (byte == 0xF0) lower = 0x90;
            if (byte == 0xF4) upper = 0x8F;
        } else {
            return false;
        }
        if (index + needed >= size) return false;
        if (data[index + 1] < lower || data[index + 1] > upper) return false;
        for (std::size_t offset = 2; offset <= needed; ++offset) if ((data[index + offset] & 0xC0) != 0x80) return false;
        index += needed + 1;
    }
    return true;
}

// The next code point of WTF-8 text at `index` (which it moves past it), and how many bytes it took.
std::uint32_t nextCodePoint(std::string_view text, std::size_t& index) {
    const auto byte = static_cast<unsigned char>(text[index]);
    const auto at = [&](std::size_t offset) { return index + offset < text.size() ? static_cast<unsigned char>(text[index + offset]) & 0x3Fu : 0u; };
    std::uint32_t codePoint;
    std::size_t length;
    if (byte < 0x80) { codePoint = byte; length = 1; }
    else if (byte < 0xE0) { codePoint = ((byte & 0x1Fu) << 6) | at(1); length = 2; }
    else if (byte < 0xF0) { codePoint = ((byte & 0x0Fu) << 12) | (at(1) << 6) | at(2); length = 3; }
    else { codePoint = ((byte & 0x07u) << 18) | (at(1) << 12) | (at(2) << 6) | at(3); length = 4; }
    index = std::min(text.size(), index + length);
    return codePoint;
}

bool isJavaScriptWhitespace(std::uint32_t codePoint) {
    switch (codePoint) {
    case 0x09: case 0x0A: case 0x0B: case 0x0C: case 0x0D: case 0x20: case 0xA0: case 0x1680: case 0x2028: case 0x2029: case 0x202F:
    case 0x205F: case 0x3000: case 0xFEFF:
        return true;
    default:
        return codePoint >= 0x2000 && codePoint <= 0x200A;
    }
}

class Parser {
public:
    Parser(std::string_view text, std::string_view skippedKey) : text_(text), skippedKey_(skippedKey) {}

    Value document() {
        skipWhitespace();
        auto value = parseValue(0);
        skipWhitespace();
        if (position_ != text_.size()) fail();
        return value;
    }

private:
    // Values are read by recursion, and so is everything that walks them after (stringify, the preparation's steps, their destruction):
    // nesting deeper than this is refused rather than running out of stack. JSON.parse has no such limit, but no project nests past a few
    // dozen levels.
    static constexpr int maximumDepth = 1000;
    [[noreturn]] void tooDeep() const {
        throw std::runtime_error("The JSON text nests deeper than " + std::to_string(maximumDepth) + " levels at position " + std::to_string(position_) + ".");
    }

    [[noreturn]] void fail() const {
        throw std::runtime_error("The JSON text is not valid at position " + std::to_string(position_) + ".");
    }

    void skipWhitespace() {
        while (position_ < text_.size()) {
            const auto character = text_[position_];
            if (character != ' ' && character != '\t' && character != '\n' && character != '\r') break;
            ++position_;
        }
    }

    bool consume(std::string_view word) {
        if (text_.substr(position_, word.size()) != word) return false;
        position_ += word.size();
        return true;
    }

    Value parseValue(int depth) {
        if (depth > maximumDepth) tooDeep();
        if (position_ >= text_.size()) fail();
        const auto character = text_[position_];
        if (character == '{') return parseObject(depth);
        if (character == '[') return parseArray(depth);
        if (character == '"') return Value::ofString(parseString());
        if (consume("true")) return Value::ofBoolean(true);
        if (consume("false")) return Value::ofBoolean(false);
        if (consume("null")) return Value{};
        return Value::ofNumber(parseNumber());
    }

    // An object's members and an array's items are gathered on a stack the parser keeps, then moved into a vector of their own size: a
    // model holds millions of small objects and arrays, and a vector grown (or reserved) one at a time allocated several times for each.
    Value parseObject(int depth) {
        ++position_;
        auto value = Value::object();
        skipWhitespace();
        if (position_ < text_.size() && text_[position_] == '}') {
            ++position_;
            return value;
        }
        const auto base = members_.size();
        constexpr std::size_t indexedFrom = 32;
        std::unordered_map<std::string, std::size_t> index;
        while (true) {
            skipWhitespace();
            if (position_ >= text_.size() || text_[position_] != '"') fail();
            auto key = parseString();
            skipWhitespace();
            if (position_ >= text_.size() || text_[position_] != ':') fail();
            ++position_;
            skipWhitespace();
            Value item;
            // The member the caller will take out unread: checked to be JSON, as JSON.parse would, and kept as null in its place.
            if (depth == 0 && !skippedKey_.empty() && key == skippedKey_) skipValue(depth + 1);
            else item = parseValue(depth + 1);
            // A key given twice keeps its first place and takes the last value, as JSON.parse does. Looked for one by one in a small object,
            // by a hash of the keys once it holds many (an object of 100,000 keys would otherwise take 5e9 comparisons).
            const auto count = members_.size() - base;
            if (count == indexedFrom) for (std::size_t at = 0; at < count; ++at) index.emplace(members_[base + at].first, at);
            std::optional<std::size_t> same;
            if (count >= indexedFrom) {
                if (const auto found = index.find(key); found != index.end()) same = found->second;
            } else {
                const auto found = std::find_if(members_.begin() + static_cast<std::ptrdiff_t>(base), members_.end(), [&](const auto& member) { return member.first == key; });
                if (found != members_.end()) same = static_cast<std::size_t>(found - members_.begin()) - base;
            }
            if (same) members_[base + *same].second = std::move(item);
            else {
                if (count >= indexedFrom) index.emplace(key, count);
                members_.emplace_back(std::move(key), std::move(item));
            }
            skipWhitespace();
            if (position_ >= text_.size()) fail();
            if (text_[position_] == ',') { ++position_; continue; }
            if (text_[position_] == '}') {
                ++position_;
                value.members.assign(std::make_move_iterator(members_.begin() + static_cast<std::ptrdiff_t>(base)), std::make_move_iterator(members_.end()));
                members_.resize(base);
                return value;
            }
            fail();
        }
    }

    Value parseArray(int depth) {
        ++position_;
        auto value = Value::array();
        skipWhitespace();
        if (position_ < text_.size() && text_[position_] == ']') {
            ++position_;
            return value;
        }
        const auto base = items_.size();
        while (true) {
            skipWhitespace();
            items_.push_back(parseValue(depth + 1));
            skipWhitespace();
            if (position_ >= text_.size()) fail();
            if (text_[position_] == ',') { ++position_; continue; }
            if (text_[position_] == ']') {
                ++position_;
                value.items.assign(std::make_move_iterator(items_.begin() + static_cast<std::ptrdiff_t>(base)), std::make_move_iterator(items_.end()));
                items_.resize(base);
                return value;
            }
            fail();
        }
    }

    // A value read only to check it is JSON, as parseValue would read it, and nothing kept.
    void skipValue(int depth) {
        if (depth > maximumDepth) tooDeep();
        if (position_ >= text_.size()) fail();
        const auto character = text_[position_];
        if (character == '{' || character == '[') {
            const char close = character == '{' ? '}' : ']';
            ++position_;
            skipWhitespace();
            if (position_ < text_.size() && text_[position_] == close) {
                ++position_;
                return;
            }
            while (true) {
                skipWhitespace();
                if (close == '}') {
                    if (position_ >= text_.size() || text_[position_] != '"') fail();
                    skipString();
                    skipWhitespace();
                    if (position_ >= text_.size() || text_[position_] != ':') fail();
                    ++position_;
                    skipWhitespace();
                }
                skipValue(depth + 1);
                skipWhitespace();
                if (position_ >= text_.size()) fail();
                if (text_[position_] == ',') { ++position_; continue; }
                if (text_[position_] == close) { ++position_; return; }
                fail();
            }
        }
        if (character == '"') { skipString(); return; }
        if (consume("true") || consume("false") || consume("null")) return;
        scanNumber();
    }

    unsigned hexQuad() {
        if (position_ + 4 > text_.size()) fail();
        unsigned value = 0;
        for (int index = 0; index < 4; ++index) {
            const auto character = text_[position_++];
            value <<= 4;
            if (character >= '0' && character <= '9') value |= static_cast<unsigned>(character - '0');
            else if (character >= 'a' && character <= 'f') value |= static_cast<unsigned>(character - 'a' + 10);
            else if (character >= 'A' && character <= 'F') value |= static_cast<unsigned>(character - 'A' + 10);
            else fail();
        }
        return value;
    }

    // A string checked as parseString reads it, nothing kept.
    void skipString() {
        ++position_;
        while (true) {
            while (position_ < text_.size() && text_[position_] != '"' && text_[position_] != '\\' && static_cast<unsigned char>(text_[position_]) >= 0x20) {
                ++position_;
            }
            if (position_ >= text_.size()) fail();
            const auto character = text_[position_];
            if (character == '"') { ++position_; return; }
            if (character != '\\') fail();
            ++position_;
            if (position_ >= text_.size()) fail();
            switch (text_[position_++]) {
            case '"': case '\\': case '/': case 'b': case 'f': case 'n': case 'r': case 't': break;
            case 'u': hexQuad(); break;
            default: fail();
            }
        }
    }

    std::string parseString() {
        ++position_;
        std::string out;
        while (true) {
            if (position_ >= text_.size()) fail();
            const auto character = static_cast<unsigned char>(text_[position_]);
            if (character == '"') {
                ++position_;
                return out;
            }
            if (character < 0x20) fail();
            if (character != '\\') {
                const auto start = position_;
                while (position_ < text_.size() && text_[position_] != '"' && text_[position_] != '\\' && static_cast<unsigned char>(text_[position_]) >= 0x20) {
                    ++position_;
                }
                out.append(text_.substr(start, position_ - start));
                continue;
            }
            ++position_;
            if (position_ >= text_.size()) fail();
            const auto escape = text_[position_++];
            switch (escape) {
            case '"': out += '"'; break;
            case '\\': out += '\\'; break;
            case '/': out += '/'; break;
            case 'b': out += '\b'; break;
            case 'f': out += '\f'; break;
            case 'n': out += '\n'; break;
            case 'r': out += '\r'; break;
            case 't': out += '\t'; break;
            case 'u': {
                auto unit = hexQuad();
                // A high surrogate followed by the escape of a low one is one code point; any other surrogate stays as it is (WTF-8).
                if (unit >= 0xD800 && unit <= 0xDBFF && text_.substr(position_, 2) == "\\u") {
                    const auto saved = position_;
                    position_ += 2;
                    const auto low = hexQuad();
                    if (low >= 0xDC00 && low <= 0xDFFF) {
                        appendCodePoint(out, 0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00));
                        break;
                    }
                    position_ = saved;
                }
                appendCodePoint(out, unit);
                break;
            }
            default:
                fail();
            }
        }
    }

    // A number's text as JSON writes it (the position moved past it), where it starts.
    std::size_t scanNumber() {
        const auto start = position_;
        if (position_ < text_.size() && text_[position_] == '-') ++position_;
        const auto digits = [&] {
            const auto from = position_;
            while (position_ < text_.size() && text_[position_] >= '0' && text_[position_] <= '9') ++position_;
            return position_ - from;
        };
        if (position_ < text_.size() && text_[position_] == '0') ++position_;
        else if (digits() == 0) fail();
        if (position_ < text_.size() && text_[position_] == '.') {
            ++position_;
            if (digits() == 0) fail();
        }
        if (position_ < text_.size() && (text_[position_] == 'e' || text_[position_] == 'E')) {
            ++position_;
            if (position_ < text_.size() && (text_[position_] == '+' || text_[position_] == '-')) ++position_;
            if (digits() == 0) fail();
        }
        return start;
    }

    double parseNumber() {
        const auto start = scanNumber();
        // strtod needs the number ended; a short one is copied to the stack rather than into a string of its own.
        const auto length = position_ - start;
        char buffer[64];
        if (length < sizeof buffer) {
            text_.copy(buffer, length, start);
            buffer[length] = '\0';
            return std::strtod(buffer, nullptr);
        }
        const std::string number(text_.substr(start, length));
        return std::strtod(number.c_str(), nullptr);
    }

    std::string_view text_;
    std::string_view skippedKey_;
    std::size_t position_ = 0;
    std::vector<std::pair<std::string, Value>> members_;
    std::vector<Value> items_;
};

// Whether a key is an array index, which a JavaScript object keeps before its other keys, in the order of their numbers.
bool isArrayIndex(const std::string& key) {
    if (key.empty() || key.size() > 10) return false;
    if (key == "0") return true;
    if (key[0] < '1' || key[0] > '9') return false;
    std::uint64_t value = 0;
    for (const auto character : key) {
        if (character < '0' || character > '9') return false;
        value = value * 10 + static_cast<std::uint64_t>(character - '0');
    }
    return value < 4294967295ULL;
}

std::vector<const std::pair<std::string, Value>*> orderedMembers(const Value& value) {
    std::vector<const std::pair<std::string, Value>*> indexes, others;
    for (const auto& member : value.members) (isArrayIndex(member.first) ? indexes : others).push_back(&member);
    std::stable_sort(indexes.begin(), indexes.end(), [](const auto* left, const auto* right) {
        return left->first.size() != right->first.size() ? left->first.size() < right->first.size() : left->first < right->first;
    });
    indexes.insert(indexes.end(), others.begin(), others.end());
    return indexes;
}

void appendQuoted(std::string& out, std::string_view text);
void appendNumber(std::string& out, double value);

void write(std::string& out, const Value& value, const std::string& gap, std::string& indent) {
    switch (value.kind) {
    case Value::Kind::null: out += "null"; return;
    case Value::Kind::boolean: out += value.boolean ? "true" : "false"; return;
    case Value::Kind::number: if (std::isfinite(value.number)) appendNumber(out, value.number); else out += "null"; return;
    case Value::Kind::string: appendQuoted(out, value.text); return;
    case Value::Kind::array: {
        if (value.items.empty()) { out += "[]"; return; }
        indent += gap;
        out += '[';
        for (std::size_t index = 0; index < value.items.size(); ++index) {
            if (index) out += ',';
            if (!gap.empty()) { out += '\n'; out += indent; }
            write(out, value.items[index], gap, indent);
        }
        indent.resize(indent.size() - gap.size());
        if (!gap.empty()) { out += '\n'; out += indent; }
        out += ']';
        return;
    }
    case Value::Kind::object: {
        if (value.members.empty()) { out += "{}"; return; }
        indent += gap;
        out += '{';
        bool first = true;
        const auto one = [&](const std::pair<std::string, Value>& member) {
            if (!first) out += ',';
            first = false;
            if (!gap.empty()) { out += '\n'; out += indent; }
            appendQuoted(out, member.first);
            out += gap.empty() ? ":" : ": ";
            write(out, member.second, gap, indent);
        };
        // Integer keys first, in the order of their numbers; an object with none (almost every one) in the order its keys were set.
        if (std::none_of(value.members.begin(), value.members.end(), [](const auto& member) { return isArrayIndex(member.first); })) {
            for (const auto& member : value.members) one(member);
        } else {
            for (const auto* member : orderedMembers(value)) one(*member);
        }
        indent.resize(indent.size() - gap.size());
        if (!gap.empty()) { out += '\n'; out += indent; }
        out += '}';
        return;
    }
    }
}

}

Value Value::ofNumber(double value) { Value result; result.kind = Kind::number; result.number = value; return result; }
Value Value::ofString(std::string value) { Value result; result.kind = Kind::string; result.text = std::move(value); return result; }
Value Value::ofBoolean(bool value) { Value result; result.kind = Kind::boolean; result.boolean = value; return result; }
Value Value::object() { Value result; result.kind = Kind::object; return result; }
Value Value::array() { Value result; result.kind = Kind::array; return result; }

const Value* Value::member(std::string_view key) const {
    if (kind != Kind::object) return nullptr;
    for (const auto& member : members) if (member.first == key) return &member.second;
    return nullptr;
}

Value* Value::member(std::string_view key) {
    if (kind != Kind::object) return nullptr;
    for (auto& member : members) if (member.first == key) return &member.second;
    return nullptr;
}

bool Value::erase(std::string_view key) {
    if (kind != Kind::object) return false;
    for (auto entry = members.begin(); entry != members.end(); ++entry) {
        if (entry->first == key) {
            members.erase(entry);
            return true;
        }
    }
    return false;
}

void Value::set(const std::string& key, Value value) {
    for (auto& member : members) {
        if (member.first == key) {
            member.second = std::move(value);
            return;
        }
    }
    members.emplace_back(key, std::move(value));
}

Value parse(std::string_view text, std::string_view skippedKey) {
    // Text that is UTF-8 already (every model the app writes) is parsed where it lies; other text as Buffer.toString would read it.
    if (isUtf8(text)) return Parser(text, skippedKey).document();
    const auto decoded = asDecodedUtf8(text);
    return Parser(decoded, skippedKey).document();
}

std::string stringify(const Value& value, int indent) {
    std::string out;
    std::string current;
    write(out, value, std::string(static_cast<std::size_t>(std::clamp(indent, 0, 10)), ' '), current);
    return out;
}

std::string numberText(double value) {
    std::string out;
    appendNumber(out, value);
    return out;
}

namespace {
std::string numberTextOf(double value);

void appendNumber(std::string& out, double value) {
    // A whole number JavaScript holds exactly (below 2^53) is written as its digits, which is what the rule below gives it.
    if (value == std::trunc(value) && std::fabs(value) < 9007199254740992.0 && value != 0) {
        char buffer[24];
        const auto written = std::to_chars(buffer, buffer + sizeof buffer, static_cast<long long>(value));
        out.append(buffer, written.ptr);
        return;
    }
    out += numberTextOf(value);
}
}

namespace {
std::string numberTextOf(double value) {
    if (std::isnan(value)) return "NaN";
    if (value == 0) return "0";
    if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
    std::string sign = value < 0 ? "-" : "";
    char buffer[64];
    const auto written = std::to_chars(buffer, buffer + sizeof buffer, std::fabs(value), std::chars_format::scientific);
    const std::string_view scientific(buffer, static_cast<std::size_t>(written.ptr - buffer));
    const auto exponentAt = scientific.find('e');
    std::string digits;
    for (const auto character : scientific.substr(0, exponentAt)) if (character != '.') digits += character;
    const int exponent = std::atoi(std::string(scientific.substr(exponentAt + 1)).c_str());
    // Number.prototype.toString (ECMA-262, Number::toString): the digits d1…dk and n, the value being 0.d1…dk × 10^n.
    const int k = static_cast<int>(digits.size());
    const int n = exponent + 1;
    if (k <= n && n <= 21) return sign + digits + std::string(static_cast<std::size_t>(n - k), '0');
    if (0 < n && n <= 21) return sign + digits.substr(0, static_cast<std::size_t>(n)) + "." + digits.substr(static_cast<std::size_t>(n));
    if (-6 < n && n <= 0) return sign + "0." + std::string(static_cast<std::size_t>(-n), '0') + digits;
    const int shown = n - 1;
    return sign + digits.substr(0, 1) + (k > 1 ? "." + digits.substr(1) : std::string()) + "e" + (shown < 0 ? "-" : "+") + std::to_string(std::abs(shown));
}
}

std::string quoted(std::string_view text) {
    std::string out;
    appendQuoted(out, text);
    return out;
}

namespace {
void appendQuoted(std::string& out, std::string_view text) {
    static const char hex[] = "0123456789abcdef";
    out += '"';
    for (std::size_t index = 0; index < text.size();) {
        // A run of characters written as they are, appended at once.
        const auto start = index;
        while (index < text.size()) {
            const auto byte = static_cast<unsigned char>(text[index]);
            if (byte < 0x20 || byte >= 0x80 || byte == '"' || byte == '\\') break;
            ++index;
        }
        if (index > start) out.append(text.data() + start, index - start);
        if (index == text.size()) break;
        const auto byte = static_cast<unsigned char>(text[index]);
        if (byte >= 0x80) {
            const auto start = index;
            const auto codePoint = nextCodePoint(text, index);
            if (codePoint >= 0xD800 && codePoint <= 0xDFFF) {
                out += "\\u";
                out += hex[(codePoint >> 12) & 0xF];
                out += hex[(codePoint >> 8) & 0xF];
                out += hex[(codePoint >> 4) & 0xF];
                out += hex[codePoint & 0xF];
            } else {
                out.append(text.substr(start, index - start));
            }
            continue;
        }
        ++index;
        switch (byte) {
        case '"': out += "\\\""; break;
        case '\\': out += "\\\\"; break;
        case '\b': out += "\\b"; break;
        case '\f': out += "\\f"; break;
        case '\n': out += "\\n"; break;
        case '\r': out += "\\r"; break;
        case '\t': out += "\\t"; break;
        default:
            if (byte < 0x20) {
                out += "\\u00";
                out += hex[byte >> 4];
                out += hex[byte & 0xF];
            } else {
                out += static_cast<char>(byte);
            }
        }
    }
    out += '"';
}
}

std::string stringOf(const Value* value) {
    if (!value) return "undefined";
    switch (value->kind) {
    case Value::Kind::null: return "null";
    case Value::Kind::boolean: return value->boolean ? "true" : "false";
    case Value::Kind::number: return numberText(value->number);
    case Value::Kind::string: return value->text;
    case Value::Kind::array: {
        std::string out;
        for (std::size_t index = 0; index < value->items.size(); ++index) {
            if (index) out += ',';
            if (value->items[index].kind != Value::Kind::null) out += stringOf(&value->items[index]);
        }
        return out;
    }
    case Value::Kind::object: return "[object Object]";
    }
    return "";
}

bool truthy(const Value* value) {
    if (!value) return false;
    switch (value->kind) {
    case Value::Kind::null: return false;
    case Value::Kind::boolean: return value->boolean;
    case Value::Kind::number: return value->number != 0 && !std::isnan(value->number);
    case Value::Kind::string: return !value->text.empty();
    default: return true;
    }
}

bool strictlyEqual(const Value* left, const Value* right) {
    if (!left || !right) return !left && !right;
    if (left->kind != right->kind) return false;
    switch (left->kind) {
    case Value::Kind::null: return true;
    case Value::Kind::boolean: return left->boolean == right->boolean;
    case Value::Kind::number: return left->number == right->number;
    case Value::Kind::string: return left->text == right->text;
    default: return left == right;
    }
}

std::size_t utf16Length(std::string_view text) {
    std::size_t units = 0;
    for (std::size_t index = 0; index < text.size();) units += nextCodePoint(text, index) >= 0x10000 ? 2 : 1;
    return units;
}

std::string utf16Prefix(std::string_view text, std::size_t limit) {
    std::string out;
    std::size_t units = 0;
    for (std::size_t index = 0; index < text.size() && units < limit;) {
        const auto start = index;
        const auto codePoint = nextCodePoint(text, index);
        if (codePoint >= 0x10000) {
            if (units + 2 > limit) {
                // The pair cut in two, as slice cuts it: its high surrogate alone.
                appendCodePoint(out, 0xD800 + ((codePoint - 0x10000) >> 10));
                return out;
            }
            units += 2;
        } else {
            units += 1;
        }
        out.append(text.substr(start, index - start));
    }
    return out;
}

std::string trim(std::string_view text) {
    std::size_t begin = 0;
    while (begin < text.size()) {
        auto next = begin;
        if (!isJavaScriptWhitespace(nextCodePoint(text, next))) break;
        begin = next;
    }
    std::size_t end = text.size();
    while (end > begin) {
        // The start of the last code point before `end`.
        auto start = end - 1;
        while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
        auto next = start;
        if (!isJavaScriptWhitespace(nextCodePoint(text, next))) break;
        end = start;
    }
    return std::string(text.substr(begin, end - begin));
}


bool isDecimalLiteral(std::string_view text) {
    std::size_t at = 0;
    const auto digits = [&] {
        const auto start = at;
        while (at < text.size() && text[at] >= '0' && text[at] <= '9') ++at;
        return at - start;
    };
    if (at < text.size() && (text[at] == '+' || text[at] == '-')) ++at;
    const auto whole = digits();
    if (at < text.size() && text[at] == '.') {
        ++at;
        if (digits() == 0 && whole == 0) return false;
    } else if (whole == 0) {
        return false;
    }
    if (at < text.size() && (text[at] == 'e' || text[at] == 'E')) {
        ++at;
        if (at < text.size() && (text[at] == '+' || text[at] == '-')) ++at;
        if (digits() == 0) return false;
    }
    return at == text.size();
}

}
