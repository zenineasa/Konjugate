/* Copyright © 2027 Zenin Easa Panthakkalakath */

#pragma once

// JSON as JavaScript reads and writes it (docs/proposals/engineCommandLine.md, stage 1): the engine's command line writes a project's CSV and
// the project itself with its result, and both must be the bytes the app wrote for them (String(number), JSON.stringify), so a run from
// the engine and a run from the app give the same files. Boost's property tree keeps every value as text and cannot tell 5 from "5", or
// write a document back, so these files are read with this instead: a value as JSON.parse makes it (numbers as doubles, strings as UTF-8,
// an object's keys in their order), and written as JSON.stringify writes it.

#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace konjugate::jsonText {

struct Value {
    enum class Kind : unsigned char { null, boolean, number, string, array, object };
    Kind kind = Kind::null;
    bool boolean = false;
    double number = 0;
    // A string's text as UTF-8, a lone surrogate (which a JavaScript string may hold) written as its three bytes (WTF-8).
    std::string text;
    std::vector<Value> items;
    // An object's keys and values in the order they were set; JSON.stringify's order (integer keys first) is applied as it writes.
    std::vector<std::pair<std::string, Value>> members;

    static Value ofNumber(double value);
    static Value ofString(std::string value);
    static Value ofBoolean(bool value);
    static Value object();
    static Value array();

    bool isObject() const { return kind == Kind::object; }
    bool isArray() const { return kind == Kind::array; }
    bool isString() const { return kind == Kind::string; }
    bool isNumber() const { return kind == Kind::number; }
    // An object's member, or null when it has none (undefined).
    const Value* member(std::string_view key) const;
    Value* member(std::string_view key);
    bool has(std::string_view key) const { return member(key) != nullptr; }
    // As `delete object[key]`: whether it was there.
    bool erase(std::string_view key);
    // As `object[key] = value`: in its place when the key is there, else last.
    void set(const std::string& key, Value value);
};

// JSON.parse of text that reached JavaScript as UTF-8 (a byte sequence that is not UTF-8 read as U+FFFD, as Buffer.toString does).
// Throws std::runtime_error for text JSON.parse refuses. A top-level member named `skippedKey` (when it is not empty) is read only as far
// as to check it is JSON, and kept as null: for a caller that takes it out unread (a project's subsystem definitions, half a large model's
// text, which the engine's preparation drops).
Value parse(std::string_view text, std::string_view skippedKey = {});
// JSON.stringify(value, null, indent).
std::string stringify(const Value& value, int indent = 0);
// String(number): the shortest digits that read back as the number, written as Number.prototype.toString writes them.
std::string numberText(double value);
// JSON.stringify of a string.
std::string quoted(std::string_view text);
// String(value) or `${value}`, with null for undefined.
std::string stringOf(const Value* value);
// Whether JavaScript takes the value as true (null for undefined).
bool truthy(const Value* value);
// Strict equality (===) of two values that are not objects or arrays.
bool strictlyEqual(const Value* left, const Value* right);
// A string's length in UTF-16 code units, as JavaScript counts it.
std::size_t utf16Length(std::string_view text);
// text.slice(0, limit), counted in UTF-16 code units.
std::string utf16Prefix(std::string_view text, std::size_t limit);
// String.prototype.trim.
std::string trim(std::string_view text);
// Whether `text` is, whole, a decimal literal as /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/ matches one; read in one pass (libc++'s
// std::regex gives up on that pattern past about a thousand digits).
bool isDecimalLiteral(std::string_view text);

}
