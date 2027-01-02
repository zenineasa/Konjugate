/* Copyright © 2027 Zenin Easa Panthakkalakath */

#include "batchRuns.hpp"
#include "childProcess.hpp"
#include "commandLine.hpp"
#include "jsonText.hpp"
#include "konjugate/processExit.hpp"
#include "modelValidator.hpp"
#include "portableCommands.hpp"
#include "projectContainer.hpp"
#include "runFolders.hpp"
#include "samplingDesign.hpp"
#include <boost/property_tree/ptree.hpp>
#include <algorithm>
#include <cctype>
#include <atomic>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#else
#include <fcntl.h>
#include <signal.h>
#include <unistd.h>
#endif
#if defined(__linux__)
#include <sched.h>
#endif

namespace konjugate {
namespace {

// The most rows a batch has, and the most values a design's points hold (rows times ranges), all of them in memory at once.
constexpr std::size_t maximumRows = 100000000;

using namespace portable;
using boost::property_tree::ptree;
using jsonText::Value;
namespace fs = std::filesystem;

// ---- Usage and arguments --------------------------------------------------------------------------------------------------------------

std::string batchUsage() {
    return invokedName() + " batch <project.kjt> (--parameters <table.csv> | --design latin-hypercube --ranges <ranges.json> --samples <n> --seed <n>) "
           "--output-dir <dir> [--slice <i>/<n>] [--jobs <k>] [--summary <outputs>] [--configuration <name|id|file.json>] [--target-time <seconds>] "
           "[--record-array-parts] [--no-fmus | --build-fmus] [--library <dir>] [--toolchains <dir>] [--cache <dir>]";
}
std::string mergeUsage() { return invokedName() + " batch-merge <dir>... --output-dir <dir>"; }
std::string designUsage() { return invokedName() + " designPoints --ranges <ranges.json> --samples <n> --seed <n>"; }

struct Arguments {
    int argc = 0;
    char** argv = nullptr;
    std::string command;
    std::vector<std::string> positionals;
    std::map<std::string, std::string> values;
    std::set<std::string> switches;
    std::optional<std::string> value(const std::string& name) const {
        const auto found = values.find(name);
        return found == values.end() ? std::nullopt : std::optional<std::string>(found->second);
    }
};

Arguments parseArguments(int argc, char** argv) {
    Arguments arguments;
    arguments.argc = argc;
    arguments.argv = argv;
    arguments.command = argv[1];
    std::set<std::string> valued, switches;
    std::string usage;
    if (arguments.command == "batch") {
        valued = {"parameters", "design", "ranges", "samples", "seed", "output-dir", "slice", "jobs", "summary", "configuration", "target-time", "library", "toolchains", "cache"};
        // --batch-worker: a process the batch itself started to run rows it is handed (runRowsInWorkers), never given by a person.
        switches = {"record-array-parts", "no-fmus", "build-fmus", "batch-worker"};
        usage = batchUsage();
    } else if (arguments.command == "batch-merge") {
        valued = {"output-dir"};
        usage = mergeUsage();
    } else {
        valued = {"ranges", "samples", "seed"};
        usage = designUsage();
    }
    for (int index = 2; index < argc; ++index) {
        const std::string token = argv[index];
        if (token.rfind("--", 0) != 0) {
            arguments.positionals.push_back(token);
            continue;
        }
        const auto name = token.substr(2);
        if (switches.contains(name)) {
            arguments.switches.insert(name);
        } else if (valued.contains(name)) {
            // The summary's outputs may be empty; every other value is something.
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
    if (arguments.command == "batch") {
        if (arguments.positionals.empty()) refuse("INVALID_USAGE", "batch needs a project. Usage: " + usage, Value::object(), exitUsage);
        if (arguments.positionals.size() > 1) {
            refuse("INVALID_USAGE", "batch takes one project, not \"" + arguments.positionals[1] + "\" as well. Usage: " + usage,
                valuesOf({{"argument", arguments.positionals[1]}}), exitUsage);
        }
        const bool table = arguments.value("parameters").has_value();
        const bool design = arguments.value("design").has_value();
        if (table == design) refuse("INVALID_USAGE", "batch needs either --parameters or --design, not both or neither. Usage: " + usage, Value::object(), exitUsage);
        if (design && *arguments.value("design") != "latin-hypercube") {
            refuse("INVALID_USAGE", "--design takes latin-hypercube, not \"" + *arguments.value("design") + "\". Usage: " + usage, valuesOf({{"design", *arguments.value("design")}}), exitUsage);
        }
        for (const char* name : {"ranges", "samples", "seed"}) {
            if (design && !arguments.value(name)) refuse("INVALID_USAGE", std::string("--design latin-hypercube needs --") + name + ". Usage: " + usage, valuesOf({{"option", std::string("--") + name}}), exitUsage);
            if (table && arguments.value(name)) refuse("INVALID_USAGE", std::string("--") + name + " goes with --design, not --parameters. Usage: " + usage, valuesOf({{"option", std::string("--") + name}}), exitUsage);
        }
    } else if (arguments.command == "batch-merge") {
        if (arguments.positionals.empty()) refuse("INVALID_USAGE", "batch-merge needs the folders to merge. Usage: " + usage, Value::object(), exitUsage);
    } else {
        if (!arguments.positionals.empty()) refuse("INVALID_USAGE", "designPoints takes no \"" + arguments.positionals[0] + "\". Usage: " + usage, valuesOf({{"argument", arguments.positionals[0]}}), exitUsage);
        for (const char* name : {"ranges", "samples", "seed"}) {
            if (!arguments.value(name)) refuse("INVALID_USAGE", std::string("designPoints needs --") + name + ". Usage: " + usage, valuesOf({{"option", std::string("--") + name}}), exitUsage);
        }
    }
    if (arguments.command != "designPoints" && !arguments.value("output-dir")) {
        refuse("INVALID_USAGE", arguments.command + " needs --output-dir. Usage: " + usage, valuesOf({{"option", "--output-dir"}}), exitUsage);
    }
    return arguments;
}

// A whole number from `lowest` up, as text written in decimal digits.
std::optional<std::size_t> wholeNumber(const std::string& text, std::size_t lowest) {
    if (text.empty() || text.size() > 12 || !std::all_of(text.begin(), text.end(), [](char character) { return character >= '0' && character <= '9'; })) return std::nullopt;
    const auto value = static_cast<std::size_t>(std::stoull(text));
    if (value < lowest) return std::nullopt;
    return value;
}

// A number as a table cell or a seed writes it: decimal digits, a sign, a point and an exponent, and nothing a JavaScript Number() would
// read differently (no hexadecimal, no Infinity).
std::optional<double> decimalNumber(const std::string& given) {
    const auto text = jsonText::trim(given);
    if (text.empty() || text.find_first_not_of("0123456789+-.eE") != std::string::npos) return std::nullopt;
    char* end = nullptr;
    const double value = std::strtod(text.c_str(), &end);
    if (end != text.c_str() + text.size() || !std::isfinite(value)) return std::nullopt;
    return value;
}

std::string readWholeFile(const fs::path& path) {
    std::ifstream stream(path, std::ios::binary);
    if (!stream) throw std::runtime_error("it could not be opened");
    std::ostringstream buffer;
    buffer << stream.rdbuf();
    if (stream.bad()) throw std::runtime_error("it could not be read");
    return buffer.str();
}

std::string readInput(const std::string& path, const std::string& what) {
    try {
        return readWholeFile(path);
    } catch (const std::exception& error) {
        refuse("INPUT_NOT_FOUND", "Could not read the " + what + " \"" + path + "\": " + error.what() + ".", valuesOf({{"path", path}}), exitInvalidInput);
    }
}

// ---- CSV ------------------------------------------------------------------------------------------------------------------------------

// RFC 4180: fields by commas, a quoted field's quotes doubled, records ended by LF or CRLF; a byte order mark before the header is left out,
// and a record with nothing in it is skipped.
std::vector<std::vector<std::string>> csvRecords(std::string_view text) {
    if (text.substr(0, 3) == "\xEF\xBB\xBF") text.remove_prefix(3);
    std::vector<std::vector<std::string>> records;
    std::vector<std::string> record;
    std::string field;
    bool quoted = false, fieldStarted = false;
    const auto endRecord = [&] {
        record.push_back(std::move(field));
        field.clear();
        if (!(record.size() == 1 && record.front().empty() && !fieldStarted)) records.push_back(std::move(record));
        record.clear();
        fieldStarted = false;
    };
    for (std::size_t at = 0; at < text.size(); ++at) {
        const char character = text[at];
        if (quoted) {
            if (character == '"') {
                if (at + 1 < text.size() && text[at + 1] == '"') {
                    field += '"';
                    ++at;
                } else {
                    quoted = false;
                    // A closing quote ends the field: only a comma or a line end may follow it.
                    if (at + 1 < text.size() && text[at + 1] != ',' && text[at + 1] != '\n' && text[at + 1] != '\r') throw std::runtime_error("a quoted field has text after its closing quote");
                }
            } else {
                field += character;
            }
        } else if (character == '"') {
            // A quote opens a field only at its start.
            if (!field.empty()) throw std::runtime_error("a field has a quote inside it that is not doubled in a quoted field");
            quoted = true;
            fieldStarted = true;
        } else if (character == ',') {
            record.push_back(std::move(field));
            field.clear();
            fieldStarted = true;
        } else if (character == '\n' || character == '\r') {
            if (character == '\r' && at + 1 < text.size() && text[at + 1] == '\n') ++at;
            endRecord();
        } else {
            field += character;
            fieldStarted = true;
        }
    }
    if (quoted) throw std::runtime_error("a quoted field is not closed");
    if (!field.empty() || !record.empty() || fieldStarted) endRecord();
    return records;
}

// ---- The rows ---------------------------------------------------------------------------------------------------------------------------

// What the rows set: a column's name and, row by row, its value.
struct Table {
    std::vector<std::string> columns;
    std::vector<std::vector<double>> rows;
    // How batch.json names where the rows came from.
    Value source;
};

// A parameter table: a header naming what each column sets, then a row per run, every cell a number. A column named `row` (as the
// parameters.csv a batch writes has) is left out: a row is numbered by its place.
Table readParameterTable(const std::string& path) {
    const auto bytes = readInput(path, "parameter table");
    std::vector<std::vector<std::string>> records;
    try {
        records = csvRecords(bytes);
    } catch (const std::exception& error) {
        refuse("TABLE_INVALID", "The parameter table \"" + path + "\" is not a CSV file: " + error.what() + ".", valuesOf({{"path", path}, {"reason", error.what()}}), exitInvalidInput);
    }
    if (records.empty()) refuse("TABLE_INVALID", "The parameter table \"" + path + "\" has no header.", valuesOf({{"path", path}, {"reason", "no header"}}), exitInvalidInput);
    Table table;
    std::vector<std::size_t> used;
    std::set<std::string> seen;
    for (std::size_t index = 0; index < records.front().size(); ++index) {
        const auto name = jsonText::trim(records.front()[index]);
        if (name == "row") continue;
        if (name.empty()) refuse("TABLE_INVALID", "Column " + std::to_string(index + 1) + " of the parameter table \"" + path + "\" has no name.",
            valuesOf({{"path", path}, {"column", std::to_string(index + 1)}}), exitInvalidInput);
        if (!seen.insert(name).second) refuse("TABLE_INVALID", "The parameter table \"" + path + "\" names \"" + name + "\" twice.", valuesOf({{"path", path}, {"column", name}}), exitInvalidInput);
        table.columns.push_back(name);
        used.push_back(index);
    }
    for (std::size_t line = 1; line < records.size(); ++line) {
        const auto& record = records[line];
        if (record.size() != records.front().size()) {
            refuse("TABLE_INVALID", "Row " + std::to_string(line) + " of the parameter table \"" + path + "\" has " + std::to_string(record.size()) + " cells, not " +
                std::to_string(records.front().size()) + ".", valuesOf({{"path", path}, {"row", std::to_string(line)}}), exitInvalidInput);
        }
        std::vector<double> values;
        for (std::size_t column = 0; column < used.size(); ++column) {
            const auto& cell = record[used[column]];
            const auto value = decimalNumber(cell);
            if (!value) {
                refuse("TABLE_INVALID", "Row " + std::to_string(line) + " of the parameter table \"" + path + "\" gives \"" + cell + "\" for " + table.columns[column] + ", not a number.",
                    valuesOf({{"path", path}, {"row", std::to_string(line)}, {"column", table.columns[column]}, {"cell", cell}}), exitInvalidInput);
            }
            values.push_back(*value);
        }
        table.rows.push_back(std::move(values));
    }
    if (table.rows.empty()) refuse("TABLE_EMPTY", "The parameter table \"" + path + "\" has no rows.", valuesOf({{"path", path}}), exitInvalidInput);
    table.source = Value::object();
    table.source.set("kind", Value::ofString("parameters"));
    table.source.set("file", Value::ofString(fs::path(path).filename().string()));
    table.source.set("sha256", Value::ofString(sha256Hex(bytes)));
    return table;
}

// ranges.json: [{ "key": "Owner.symbol", "minimum": number, "maximum": number }], the ranges src/fittedSampling.mjs takes.
std::vector<sampling::Range> readRanges(const std::string& path) {
    const auto bytes = readInput(path, "ranges");
    const auto refuseRanges = [&](const std::string& reason) {
        refuse("RANGES_INVALID", "The ranges \"" + path + "\" cannot be used: " + reason + ".", valuesOf({{"path", path}, {"reason", reason}}), exitInvalidInput);
    };
    Value parsed;
    try {
        parsed = jsonText::parse(bytes);
    } catch (const std::exception& error) {
        refuseRanges(std::string("it is not JSON (") + error.what() + ")");
    }
    if (!parsed.isArray()) refuseRanges("it is not a list of { key, minimum, maximum }");
    std::vector<sampling::Range> ranges;
    std::set<std::string> seen;
    for (const auto& item : parsed.items) {
        const auto* key = item.member("key");
        const auto* minimum = item.member("minimum");
        const auto* maximum = item.member("maximum");
        if (!item.isObject() || !key || !key->isString() || jsonText::trim(key->text).empty() || !minimum || !minimum->isNumber() || !maximum || !maximum->isNumber()) {
            refuseRanges("each range is { \"key\": name, \"minimum\": number, \"maximum\": number }");
        }
        // JSON's 1e400 is read as Infinity, which would sample nothing but NaN.
        if (!std::isfinite(minimum->number) || !std::isfinite(maximum->number)) refuseRanges("\"" + key->text + "\" has a minimum or a maximum that is not a finite number");
        // parameters.csv numbers its rows in a column named `row`, which a parameter table leaves out when read.
        if (jsonText::trim(key->text) == "row") refuseRanges("a range may not be named \"row\"");
        if (!seen.insert(key->text).second) refuseRanges("\"" + key->text + "\" is named twice");
        ranges.push_back({key->text, minimum->number, maximum->number});
    }
    return ranges;
}

struct Design {
    std::vector<sampling::Range> ranges;
    std::size_t samples = 0;
    double seed = 1;
};

Design readDesign(const Arguments& arguments) {
    Design design;
    design.ranges = readRanges(*arguments.value("ranges"));
    const auto samples = wholeNumber(*arguments.value("samples"), 1);
    if (!samples || *samples > maximumRows) {
        refuse("INVALID_USAGE", "--samples takes a whole number from 1, not \"" + *arguments.value("samples") + "\". Usage: " + batchUsage(),
            valuesOf({{"option", "--samples"}}), exitUsage);
    }
    if (*samples * design.ranges.size() > maximumRows) {
        refuse("INVALID_USAGE", "--samples " + *arguments.value("samples") + " over " + std::to_string(design.ranges.size()) + " ranges is more than " +
            std::to_string(maximumRows) + " values. Usage: " + batchUsage(), valuesOf({{"option", "--samples"}}), exitUsage);
    }
    design.samples = *samples;
    const auto seed = decimalNumber(*arguments.value("seed"));
    if (!seed) refuse("INVALID_USAGE", "--seed takes a number, not \"" + *arguments.value("seed") + "\". Usage: " + batchUsage(), valuesOf({{"option", "--seed"}}), exitUsage);
    design.seed = *seed;
    return design;
}

Table designTable(const Design& design) {
    Table table;
    for (const auto& range : design.ranges) table.columns.push_back(range.key);
    table.rows = sampling::samplingPoints(design.ranges, design.samples, design.seed);
    table.source = Value::object();
    table.source.set("kind", Value::ofString("latin-hypercube"));
    table.source.set("seed", Value::ofNumber(design.seed));
    table.source.set("samples", Value::ofNumber(static_cast<double>(design.samples)));
    auto ranges = Value::array();
    for (const auto& range : design.ranges) {
        auto entry = Value::object();
        entry.set("key", Value::ofString(range.key));
        entry.set("minimum", Value::ofNumber(range.minimum));
        entry.set("maximum", Value::ofNumber(range.maximum));
        ranges.items.push_back(std::move(entry));
    }
    table.source.set("ranges", std::move(ranges));
    return table;
}

// ---- Setting a row's values -----------------------------------------------------------------------------------------------------------

ptree& childAt(ptree& parent, std::size_t index) {
    auto iterator = parent.begin();
    std::advance(iterator, static_cast<std::ptrdiff_t>(index));
    return iterator->second;
}

ptree::path_type keyPath(const std::string& key) { return ptree::path_type(key, '\0'); }

// What a column sets, found in the document as the engine runs it: a shared parameter by its name (or symbol), a node's start value as
// Owner.state (the state's symbol or name), a node's parameter (a source term's or a condition's), a relationship's or a relationship
// array's as Owner.symbol.
struct Setter {
    enum class Kind { shared, state, termParameter, conditionParameter, edgeParameter, arrayParameter };
    Kind kind = Kind::shared;
    std::size_t owner = 0;
    std::size_t part = 0;
    std::size_t parameter = 0;
    std::string symbol;
    std::string description;
};

bool isNull(const ptree& tree) { return tree.empty() && (tree.data().empty() || tree.data() == "null"); }

std::string textOf(const ptree& tree, const char* key) {
    const auto child = tree.get_child_optional(keyPath(key));
    return child && child->empty() ? child->data() : std::string();
}

bool linked(const ptree& parameter) {
    const auto link = parameter.get_child_optional("sharedParameterId");
    return link && !isNull(*link);
}

// What a column sets: one value, or a node's parameter of one symbol in each of its source terms and conditions that has it (a node's mass
// that each of its terms keeps), which a person means together.
std::vector<Setter> resolveColumn(const ptree& document, const std::string& key) {
    std::vector<Setter> found;
    std::vector<std::string> linkedTo;
    const auto consider = [&](Setter setter, const ptree* parameter) {
        if (parameter && linked(*parameter)) {
            linkedTo.push_back(setter.description);
            return;
        }
        found.push_back(std::move(setter));
    };
    if (const auto shared = document.get_child_optional("sharedParameters")) {
        std::size_t index = 0;
        for (const auto& [unused, parameter] : *shared) {
            if (textOf(parameter, "name") == key || textOf(parameter, "symbol") == key) {
                Setter setter;
                setter.kind = Setter::Kind::shared;
                setter.owner = index;
                setter.description = "the shared parameter " + textOf(parameter, "name");
                found.push_back(setter);
            }
            ++index;
        }
    }
    for (std::size_t dot = key.find('.'); dot != std::string::npos; dot = key.find('.', dot + 1)) {
        const auto ownerName = key.substr(0, dot);
        const auto symbol = key.substr(dot + 1);
        if (const auto nodes = document.get_child_optional("nodes")) {
            std::size_t nodeIndex = 0;
            for (const auto& [unused, node] : *nodes) {
                if (textOf(node, "name") == ownerName && textOf(node, "deleted") != "true") {
                    if (const auto states = node.get_child_optional("states")) {
                        std::size_t stateIndex = 0;
                        for (const auto& [unusedState, state] : *states) {
                            if (textOf(state, "symbol") == symbol || textOf(state, "name") == symbol) {
                                consider({Setter::Kind::state, nodeIndex, stateIndex, 0, {}, "the start value of " + ownerName + "'s " + textOf(state, "name")}, nullptr);
                            }
                            ++stateIndex;
                        }
                    }
                    for (const char* listName : {"sourceTerms", "conditions"}) {
                        const bool condition = std::string(listName) == "conditions";
                        const auto list = node.get_child_optional(listName);
                        if (!list) continue;
                        std::size_t partIndex = 0;
                        for (const auto& [unusedPart, part] : *list) {
                            if (const auto parameters = part.get_child_optional("parameters")) {
                                std::size_t parameterIndex = 0;
                                for (const auto& [unusedParameter, parameter] : *parameters) {
                                    if (textOf(parameter, "symbol") == symbol) {
                                        consider({condition ? Setter::Kind::conditionParameter : Setter::Kind::termParameter, nodeIndex, partIndex, parameterIndex, {},
                                                     ownerName + "'s parameter " + symbol}, &parameter);
                                    }
                                    ++parameterIndex;
                                }
                            }
                            ++partIndex;
                        }
                    }
                }
                ++nodeIndex;
            }
        }
        if (const auto edges = document.get_child_optional("edges")) {
            std::size_t edgeIndex = 0;
            for (const auto& [unused, edge] : *edges) {
                if (textOf(edge, "name") == ownerName && !edge.get_child_optional("sentinel")) {
                    if (const auto parameters = edge.get_child_optional("parameters")) {
                        std::size_t parameterIndex = 0;
                        for (const auto& [unusedParameter, parameter] : *parameters) {
                            if (textOf(parameter, "symbol") == symbol) {
                                consider({Setter::Kind::edgeParameter, edgeIndex, 0, parameterIndex, {}, ownerName + "'s parameter " + symbol}, &parameter);
                            }
                            ++parameterIndex;
                        }
                    }
                }
                ++edgeIndex;
            }
        }
        if (const auto arrays = document.get_child_optional("relationshipArrays")) {
            std::size_t arrayIndex = 0;
            for (const auto& [unused, array] : *arrays) {
                if (textOf(array, "name") == ownerName) {
                    if (const auto parameters = array.get_child_optional("definition.parameters")) {
                        std::size_t parameterIndex = 0;
                        for (const auto& [unusedParameter, parameter] : *parameters) {
                            if (textOf(parameter, "symbol") == symbol) {
                                consider({Setter::Kind::arrayParameter, arrayIndex, 0, parameterIndex, symbol, "the relationship array " + ownerName + "'s parameter " + symbol}, &parameter);
                            }
                            ++parameterIndex;
                        }
                    }
                }
                ++arrayIndex;
            }
        }
    }
    const auto nodeParameter = [](const Setter& setter) { return setter.kind == Setter::Kind::termParameter || setter.kind == Setter::Kind::conditionParameter; };
    if (found.size() == 1 || (!found.empty() && std::all_of(found.begin(), found.end(), [&](const Setter& setter) {
            return nodeParameter(setter) && setter.owner == found.front().owner && setter.description == found.front().description;
        }))) {
        return found;
    }
    if (found.empty() && !linkedTo.empty()) {
        refuse("PARAMETER_LINKED", "\"" + key + "\" is " + linkedTo.front() + ", which takes its value from a shared parameter: name the shared parameter instead.",
            valuesOf({{"column", key}}), exitInvalidInput);
    }
    if (found.empty()) {
        refuse("PARAMETER_NOT_FOUND", "\"" + key + "\" names no parameter or start value of the project: a shared parameter by its name, or Owner.symbol for a node's or a "
            "relationship's parameter, or Owner.state for a node's start value.", valuesOf({{"column", key}}), exitInvalidInput);
    }
    std::string named;
    for (std::size_t index = 0; index < found.size(); ++index) named += (index ? "; " : "") + found[index].description;
    refuse("PARAMETER_AMBIGUOUS", "\"" + key + "\" could be any of " + std::to_string(found.size()) + ": " + named + ". Rename one of them in the project.",
        valuesOf({{"column", key}, {"count", std::to_string(found.size())}}), exitInvalidInput);
}

// The value written as the text JSON would hold it (String(number)), so the engine reads it as it reads the same value from a project.
void applySetter(ptree& document, const Setter& setter, const std::string& text) {
    switch (setter.kind) {
    case Setter::Kind::shared:
        childAt(document.get_child("sharedParameters"), setter.owner).put("value", text);
        return;
    case Setter::Kind::state:
        childAt(childAt(document.get_child("nodes"), setter.owner).get_child("states"), setter.part).put("initialValue", text);
        return;
    case Setter::Kind::termParameter:
    case Setter::Kind::conditionParameter: {
        auto& node = childAt(document.get_child("nodes"), setter.owner);
        auto& part = childAt(node.get_child(setter.kind == Setter::Kind::conditionParameter ? "conditions" : "sourceTerms"), setter.part);
        childAt(part.get_child("parameters"), setter.parameter).put("value", text);
        return;
    }
    case Setter::Kind::edgeParameter:
        childAt(childAt(document.get_child("edges"), setter.owner).get_child("parameters"), setter.parameter).put("value", text);
        return;
    case Setter::Kind::arrayParameter: {
        // The definition's value, and every member's where the array gives each member its own (docs/relationshipArrays.md, perMember).
        // A definition whose members each have their own keeps no value of its own, and is given none.
        auto& array = childAt(document.get_child("relationshipArrays"), setter.owner);
        auto& parameter = childAt(array.get_child("definition.parameters"), setter.parameter);
        auto column = array.get_child_optional(ptree::path_type("perMember", '\0') / keyPath("parameters") / keyPath(setter.symbol));
        if (!column || parameter.get_child_optional("value")) parameter.put("value", text);
        if (column) for (auto& [unused, member] : *column) if (!isNull(member)) member.put_value(text);
        return;
    }
    }
}

// ---- What the summary gives -----------------------------------------------------------------------------------------------------------

// An output `--summary` names: Owner.state (a node's state by its symbol or name) at its last sample, or min(...), max(...), mean(...) of
// it over the run's samples.
struct SummaryOutput {
    enum class Aggregate { last, minimum, maximum, mean };
    std::string header;
    Aggregate aggregate = Aggregate::last;
    double stateId = 0;
};

// --summary's outputs, separated by commas outside parentheses; a name holding a comma (or a quote) may be given in double quotes, its
// quotes doubled, as a CSV field is.
std::vector<std::string> splitSummary(const std::string& text) {
    std::vector<std::string> items;
    std::string current;
    int depth = 0;
    bool quoted = false, wasQuoted = false;
    for (std::size_t at = 0; at < text.size(); ++at) {
        const char character = text[at];
        if (quoted) {
            if (character == '"' && at + 1 < text.size() && text[at + 1] == '"') { current += '"'; ++at; }
            else if (character == '"') quoted = false;
            else current += character;
            continue;
        }
        if (character == '"' && jsonText::trim(current).empty() && depth == 0) {
            current.clear();
            quoted = wasQuoted = true;
            continue;
        }
        if (character == '(') ++depth;
        if (character == ')' && depth > 0) --depth;
        if (character == ',' && depth == 0) {
            items.push_back(wasQuoted ? current : jsonText::trim(current));
            current.clear();
            wasQuoted = false;
        } else if (!(wasQuoted && std::isspace(static_cast<unsigned char>(character)))) {
            current += character;
        }
    }
    items.push_back(wasQuoted ? current : jsonText::trim(current));
    items.erase(std::remove(items.begin(), items.end(), std::string()), items.end());
    return items;
}

std::vector<SummaryOutput> resolveSummary(const Value& document, const std::string& given) {
    std::vector<SummaryOutput> outputs;
    std::set<std::string> seen;
    for (const auto& item : splitSummary(given)) {
        SummaryOutput output;
        output.header = item;
        std::string name = item;
        static const std::vector<std::pair<std::string, SummaryOutput::Aggregate>> aggregates = {
            {"last(", SummaryOutput::Aggregate::last}, {"min(", SummaryOutput::Aggregate::minimum}, {"max(", SummaryOutput::Aggregate::maximum}, {"mean(", SummaryOutput::Aggregate::mean}};
        for (const auto& [prefix, aggregate] : aggregates) {
            if (item.size() > prefix.size() && item.rfind(prefix, 0) == 0 && item.back() == ')') {
                output.aggregate = aggregate;
                name = jsonText::trim(item.substr(prefix.size(), item.size() - prefix.size() - 1));
                // max("Owner, with a comma.state"): the name in quotes, its quotes doubled.
                if (name.size() >= 2 && name.front() == '"' && name.back() == '"') {
                    std::string unquoted;
                    for (std::size_t at = 1; at + 1 < name.size(); ++at) {
                        unquoted += name[at];
                        if (name[at] == '"' && name[at + 1] == '"') ++at;
                    }
                    name = unquoted;
                }
                break;
            }
        }
        if (!seen.insert(item).second) refuse("SUMMARY_INVALID", "--summary names \"" + item + "\" twice.", valuesOf({{"output", item}}), exitUsage);
        std::vector<double> found;
        const auto* nodes = document.member("nodes");
        for (std::size_t dot = name.find('.'); dot != std::string::npos && nodes && nodes->isArray(); dot = name.find('.', dot + 1)) {
            const auto ownerName = name.substr(0, dot);
            const auto stateName = name.substr(dot + 1);
            for (const auto& node : nodes->items) {
                if (jsonText::truthy(node.member("deleted")) || jsonText::stringOf(node.member("name")) != ownerName) continue;
                const auto* states = node.member("states");
                if (!states || !states->isArray()) continue;
                for (const auto& state : states->items) {
                    const auto* id = state.member("id");
                    if ((jsonText::stringOf(state.member("symbol")) == stateName || jsonText::stringOf(state.member("name")) == stateName) && id && id->isNumber()) found.push_back(id->number);
                }
            }
        }
        if (found.empty()) {
            refuse("SUMMARY_OUTPUT_NOT_FOUND", "--summary names \"" + name + "\", which is no node's state: name one as Owner.state, or min(Owner.state), max(...), mean(...).",
                valuesOf({{"output", item}}), exitUsage);
        }
        if (found.size() > 1) {
            refuse("SUMMARY_OUTPUT_AMBIGUOUS", "--summary names \"" + name + "\", which " + std::to_string(found.size()) + " states could be. Rename one of their nodes in the project.",
                valuesOf({{"output", item}, {"count", std::to_string(found.size())}}), exitUsage);
        }
        output.stateId = found.front();
        outputs.push_back(output);
    }
    return outputs;
}

// Each output's value over the samples the run's CSV holds (those from time 0), as String(number) writes it; empty when the run has none.
std::vector<std::string> summaryValues(const std::vector<SummaryOutput>& outputs, const ResultColumns& columns) {
    std::vector<std::string> values;
    const auto width = columns.stateIds.size();
    for (const auto& output : outputs) {
        std::optional<std::size_t> position;
        for (std::size_t index = 0; index < width; ++index) if (columns.stateIds[index] == output.stateId) { position = index; break; }
        std::optional<double> result;
        double sum = 0;
        std::size_t count = 0;
        for (std::size_t sample = 0; position && sample < columns.times.size(); ++sample) {
            if (columns.times[sample] < 0) continue;
            const double value = columns.values[sample * width + *position];
            ++count;
            sum += value;
            if (!result || output.aggregate == SummaryOutput::Aggregate::last) {
                result = value;
            } else if (output.aggregate == SummaryOutput::Aggregate::minimum) {
                if (std::isnan(value) || value < *result) result = value;
            } else if (output.aggregate == SummaryOutput::Aggregate::maximum) {
                if (std::isnan(value) || value > *result) result = value;
            }
        }
        if (result && output.aggregate == SummaryOutput::Aggregate::mean) result = sum / static_cast<double>(count);
        values.push_back(result ? jsonText::numberText(*result) : std::string());
    }
    return values;
}

// ---- Rows as the folder keeps them ----------------------------------------------------------------------------------------------------

// One row's outcome: runs/row-<n>.json, written after its CSV (runs/row-<n>.csv), so a row whose record is there has finished.
struct RowRecord {
    std::size_t row = 0;
    bool ok = false;
    std::string code;
    std::string message;
    std::string failureCode;
    std::vector<std::string> summary;
};

std::string rowName(std::size_t row, std::size_t width) {
    auto digits = std::to_string(row);
    if (digits.size() < width) digits.insert(0, width - digits.size(), '0');
    return "row-" + digits;
}

std::string recordJson(const RowRecord& record) {
    auto object = Value::object();
    object.set("row", Value::ofNumber(static_cast<double>(record.row)));
    object.set("status", Value::ofString(record.ok ? "ok" : "failed"));
    if (!record.ok) {
        object.set("code", Value::ofString(record.code));
        object.set("message", Value::ofString(record.message));
        if (!record.failureCode.empty()) object.set("failureCode", Value::ofString(record.failureCode));
    }
    auto summary = Value::array();
    for (const auto& value : record.summary) summary.items.push_back(Value::ofString(value));
    object.set("summary", std::move(summary));
    return jsonText::stringify(object, 0) + "\n";
}

// The record of `row` in `runs`, when the row has finished there (and, when it succeeded, its CSV is there too); nothing otherwise, so the
// row runs again.
std::optional<RowRecord> readRecord(const fs::path& runs, std::size_t row, std::size_t width, std::size_t summaryCount) {
    const auto name = rowName(row, width);
    std::error_code error;
    if (!fs::is_regular_file(runs / (name + ".json"), error)) return std::nullopt;
    try {
        const auto parsed = jsonText::parse(readWholeFile(runs / (name + ".json")));
        const auto* number = parsed.member("row");
        const auto* status = parsed.member("status");
        const auto* summary = parsed.member("summary");
        if (!number || !number->isNumber() || number->number != static_cast<double>(row) || !status || !status->isString() || !summary || !summary->isArray()) return std::nullopt;
        RowRecord record;
        record.row = row;
        record.ok = status->text == "ok";
        if (!record.ok && status->text != "failed") return std::nullopt;
        if (!record.ok) {
            const auto* code = parsed.member("code");
            const auto* message = parsed.member("message");
            const auto* failure = parsed.member("failureCode");
            if (!code || !code->isString() || !message || !message->isString()) return std::nullopt;
            record.code = code->text;
            record.message = message->text;
            if (failure && failure->isString()) record.failureCode = failure->text;
        }
        for (const auto& value : summary->items) {
            if (!value.isString()) return std::nullopt;
            record.summary.push_back(value.text);
        }
        if (record.summary.size() != (record.ok ? summaryCount : 0)) return std::nullopt;
        if (record.ok && !fs::is_regular_file(runs / (name + ".csv"), error)) return std::nullopt;
        return record;
    } catch (const std::exception&) {
        return std::nullopt;
    }
}

void writeOutput(const fs::path& path, const std::string& bytes) {
    try {
        writeFileAtomically(path, bytes);
    } catch (const std::exception& error) {
        refuse("OUTPUT_UNWRITABLE", "Could not write \"" + path.string() + "\": " + error.what() + ".", valuesOf({{"path", path.string()}, {"reason", error.what()}}), exitFailed);
    }
}

void makeFolder(const fs::path& path) {
    std::error_code error;
    fs::create_directories(path, error);
    if (error || !fs::is_directory(path)) {
        refuse("OUTPUT_UNWRITABLE", "Could not make the folder \"" + path.string() + "\": " + (error ? error.message() : std::string("it is not a folder")) + ".",
            valuesOf({{"path", path.string()}, {"reason", error ? error.message() : std::string("not a folder")}}), exitFailed);
    }
}

// The files a killed engine left half written in a batch's runs/ (`<row file>.tmp-<random>-<process>-<count>`, commandLine.cpp
// temporaryBeside), taken away when the batch is run again: only those whose process has ended, so a file another engine is writing stays.
void sweepHalfWritten(const fs::path& runs) {
#if !defined(_WIN32)
    std::error_code error;
    std::vector<fs::path> gone;
    for (fs::directory_iterator entry(runs, error), end; !error && entry != end; entry.increment(error)) {
        const auto name = entry->path().filename().string();
        const auto at = name.find(".tmp-");
        if (at == std::string::npos) continue;
        std::istringstream parts(name.substr(at + 5));
        std::string random, process, count;
        if (!std::getline(parts, random, '-') || !std::getline(parts, process, '-') || !std::getline(parts, count) || process.empty() || process.size() > 9 ||
            !std::all_of(process.begin(), process.end(), [](char c) { return c >= '0' && c <= '9'; })) continue;
        if (::kill(static_cast<pid_t>(std::stol(process)), 0) != 0 && errno == ESRCH) gone.push_back(entry->path());
    }
    for (const auto& path : gone) fs::remove(path, error);
#else
    (void)runs;
#endif
}

// parameters.csv: a `row` column, then a column per parameter, a line per row, each value as String(number) writes it.
std::string parametersCsv(const std::vector<std::string>& columns, const std::vector<std::vector<std::string>>& cells) {
    std::string csv = "row";
    for (const auto& column : columns) csv += "," + csvField(column);
    csv += '\n';
    for (std::size_t row = 0; row < cells.size(); ++row) {
        csv += std::to_string(row + 1);
        for (const auto& cell : cells[row]) csv += "," + csvField(cell);
        csv += '\n';
    }
    return csv;
}

// summary.csv: a line per finished row, in the rows' order: its number, its values, its status and the code it failed with, and the
// outputs --summary names.
std::string summaryCsv(const std::vector<std::string>& columns, const std::vector<std::string>& outputs, const std::vector<std::vector<std::string>>& cells,
    const std::vector<RowRecord>& records) {
    std::string csv = "row";
    for (const auto& column : columns) csv += "," + csvField(column);
    csv += ",status,code";
    for (const auto& output : outputs) csv += "," + csvField(output);
    csv += '\n';
    for (const auto& record : records) {
        csv += std::to_string(record.row);
        for (const auto& cell : cells[record.row - 1]) csv += "," + csvField(cell);
        csv += record.ok ? ",ok," : ",failed," + csvField(record.code);
        for (std::size_t index = 0; index < outputs.size(); ++index) csv += "," + (record.ok ? csvField(record.summary[index]) : std::string());
        csv += '\n';
    }
    return csv;
}

// batch.json: what the batch is (its identity, the same in every slice of it), the slice when it is one, and every finished row's status.
std::string batchJson(const Value& identity, const std::optional<std::pair<std::size_t, std::size_t>>& slice, const std::vector<RowRecord>& records, std::size_t width) {
    auto object = identity;
    if (slice) {
        auto entry = Value::object();
        entry.set("index", Value::ofNumber(static_cast<double>(slice->first)));
        entry.set("count", Value::ofNumber(static_cast<double>(slice->second)));
        object.set("slice", std::move(entry));
    }
    const auto succeeded = std::count_if(records.begin(), records.end(), [](const RowRecord& record) { return record.ok; });
    object.set("succeeded", Value::ofNumber(static_cast<double>(succeeded)));
    object.set("failed", Value::ofNumber(static_cast<double>(records.size() - static_cast<std::size_t>(succeeded))));
    auto runs = Value::array();
    for (const auto& record : records) {
        auto entry = Value::object();
        entry.set("row", Value::ofNumber(static_cast<double>(record.row)));
        entry.set("status", Value::ofString(record.ok ? "ok" : "failed"));
        if (record.ok) {
            entry.set("file", Value::ofString("runs/" + rowName(record.row, width) + ".csv"));
        } else {
            entry.set("code", Value::ofString(record.code));
            entry.set("message", Value::ofString(record.message));
            if (!record.failureCode.empty()) entry.set("failureCode", Value::ofString(record.failureCode));
        }
        runs.items.push_back(std::move(entry));
    }
    object.set("runs", std::move(runs));
    return jsonText::stringify(object, 2) + "\n";
}

// A batch.json's identity: every member but those batchJson adds after it.
std::optional<Value> identityOf(const fs::path& batchFile) {
    std::error_code error;
    if (!fs::is_regular_file(batchFile, error)) return std::nullopt;
    Value parsed;
    try {
        parsed = jsonText::parse(readWholeFile(batchFile));
    } catch (const std::exception&) {
        return Value();
    }
    if (!parsed.isObject()) return Value();
    for (const char* key : {"slice", "succeeded", "failed", "runs"}) parsed.erase(key);
    return parsed;
}

// The first member two identities differ in, for a person to be told.
std::string firstDifference(const Value& left, const Value& right) {
    if (!left.isObject() || !right.isObject()) return "batch.json";
    for (const auto& [key, value] : left.members) {
        const auto* other = right.member(key);
        if (!other || jsonText::stringify(*other) != jsonText::stringify(value)) return key;
    }
    for (const auto& [key, value] : right.members) if (!left.member(key)) return key;
    return "batch.json";
}

std::size_t digitsOf(std::size_t value) { return std::to_string(value).size(); }

// ---- The batch ------------------------------------------------------------------------------------------------------------------------

struct Batch {
    std::string projectPath;
    ReadProject project;
    Value document;
    ptree configuration;
    std::string configurationName;
    double targetTime = 0;
    std::vector<std::string> columns;
    std::vector<std::vector<Setter>> setters;
    std::vector<std::vector<double>> rows;
    std::vector<std::vector<std::string>> cells;
    std::vector<SummaryOutput> summary;
    std::vector<std::string> summaryHeaders;
    fs::path outputDirectory;
    fs::path runs;
    std::size_t width = 1;
    Value identity;
    std::optional<std::pair<std::size_t, std::size_t>> slice;
    bool implementations = false;
};

bool namesAnImplementation(const ptree& tree) {
    for (const auto& [key, child] : tree) if (key == "implementation" || namesAnImplementation(child)) return true;
    return false;
}

Batch prepareBatch(const Arguments& arguments) {
    Batch batch;
    batch.projectPath = arguments.positionals.front();
    batch.outputDirectory = *arguments.value("output-dir");
    batch.runs = batch.outputDirectory / "runs";
    if (const auto slice = arguments.value("slice")) {
        const auto slash = slice->find('/');
        const auto index = slash == std::string::npos ? std::nullopt : wholeNumber(slice->substr(0, slash), 1);
        const auto count = slash == std::string::npos ? std::nullopt : wholeNumber(slice->substr(slash + 1), 1);
        if (!index || !count || *index > *count) {
            refuse("INVALID_USAGE", "--slice takes i/n, i from 1 to n, not \"" + *slice + "\". Usage: " + batchUsage(), valuesOf({{"option", "--slice"}}), exitUsage);
        }
        batch.slice = std::make_pair(*index, *count);
    }
    const auto folders = runFoldersFrom(arguments.argc, arguments.argv);
    auto table = arguments.value("parameters") ? readParameterTable(*arguments.value("parameters")) : designTable(readDesign(arguments));
    batch.project = readProject(batch.projectPath, true, folders, arguments.switches);
    try {
        batch.document = jsonText::parse(batch.project.text);
    } catch (const std::exception&) {
        refuse("CORRUPT_PAYLOAD", "Could not read or decode \"" + batch.projectPath + "\": the project's model is not valid JSON.", valuesOf({{"path", batch.projectPath}}), exitInvalidInput);
    }
    const auto chosen = chooseConfiguration(batch.document, batch.project.document, arguments.value("configuration"));
    batch.configurationName = chosen.name;
    batch.targetTime = targetTimeOf(arguments.value("target-time"), chosen);
    const bool recordArrayParts = arguments.switches.contains("record-array-parts");
    batch.configuration = runConfigurationFor(chosen, batch.targetTime, recordArrayParts, folders, batch.project);
    batch.columns = table.columns;
    for (const auto& column : batch.columns) batch.setters.push_back(resolveColumn(batch.project.document, column));
    batch.rows = std::move(table.rows);
    for (const auto& row : batch.rows) {
        std::vector<std::string> texts;
        for (const auto value : row) texts.push_back(jsonText::numberText(value));
        batch.cells.push_back(std::move(texts));
    }
    batch.summary = resolveSummary(batch.document, arguments.value("summary").value_or(""));
    for (const auto& output : batch.summary) batch.summaryHeaders.push_back(output.header);
    batch.width = digitsOf(batch.rows.size());
    batch.implementations = namesAnImplementation(batch.project.document);

    std::string projectBytes;
    try {
        projectBytes = readWholeFile(batch.projectPath);
    } catch (const std::exception& error) {
        refuse("INPUT_NOT_FOUND", "Could not read \"" + batch.projectPath + "\": " + error.what() + ".", valuesOf({{"path", batch.projectPath}}), exitInvalidInput);
    }
    batch.identity = Value::object();
    batch.identity.set("batchVersion", Value::ofNumber(1));
    batch.identity.set("engineVersion", Value::ofString(konjugateVersion()));
    auto project = Value::object();
    project.set("file", Value::ofString(fs::path(batch.projectPath).filename().string()));
    project.set("sha256", Value::ofString(sha256Hex(projectBytes)));
    batch.identity.set("project", std::move(project));
    batch.identity.set("configuration", Value::ofString(batch.configurationName));
    // Its contents too: a configuration file changed between slices, or before a batch is resumed, is another batch.
    batch.identity.set("configurationSha256", Value::ofString(sha256Hex(chosen.text)));
    batch.identity.set("targetTime", Value::ofNumber(batch.targetTime));
    batch.identity.set("recordArrayParts", Value::ofBoolean(recordArrayParts));
    batch.identity.set("table", std::move(table.source));
    auto columns = Value::array();
    for (const auto& column : batch.columns) columns.items.push_back(Value::ofString(column));
    batch.identity.set("columns", std::move(columns));
    batch.identity.set("rows", Value::ofNumber(static_cast<double>(batch.rows.size())));
    auto summary = Value::array();
    for (const auto& header : batch.summaryHeaders) summary.items.push_back(Value::ofString(header));
    batch.identity.set("summary", std::move(summary));
    return batch;
}

// This invocation's rows: every row, or its slice's (i, i+n, i+2n, …).
std::vector<std::size_t> rowsOf(const Batch& batch) {
    std::vector<std::size_t> rows;
    for (std::size_t row = batch.slice ? batch.slice->first : 1; row <= batch.rows.size(); row += batch.slice ? batch.slice->second : 1) rows.push_back(row);
    return rows;
}

// One row run here: the document copied, the row's values set, validated and run, its CSV and then its record written. A row that fails
// is a record with its code; only a file that cannot be written is refused, which ends the batch.
RowRecord runRow(const Batch& batch, std::size_t row, const fs::path& scratch) {
    RowRecord record;
    record.row = row;
    const auto name = rowName(row, batch.width);
    std::string csv;
    try {
        auto document = batch.project.document;
        for (std::size_t column = 0; column < batch.setters.size(); ++column) {
            for (const auto& setter : batch.setters[column]) applySetter(document, setter, batch.cells[row - 1][column]);
        }
        const auto validation = validateModel(document);
        if (!validation.valid) {
            std::string first;
            for (const auto& issue : validation.issues) if (issue.severity == "error") { first = issue.message; break; }
            refuse("MODEL_INVALID", "The model with this row's values does not pass validation" + (first.empty() ? std::string(".") : ": " + first), valuesOf({{"issue", first}}), exitValidationErrors);
        }
        const auto resultPath = scratch / (name + ".bin");
        struct Cleanup {
            fs::path path;
            ~Cleanup() { std::error_code ignored; fs::remove(path, ignored); }
        } cleanup{resultPath};
        const auto simulated = simulateRun(document, batch.configuration, validation.plan, resultPath);
        csv = resultCsv(batch.document, simulated.columns);
        record.summary = summaryValues(batch.summary, simulated.columns);
        record.ok = true;
    } catch (const Refusal& refusal) {
        record.code = refusal.code;
        record.message = refusal.what();
        if (const auto* failure = refusal.values.member("failureCode")) record.failureCode = jsonText::stringOf(failure);
    } catch (const std::exception& error) {
        record.code = "ENGINE_FAILURE";
        record.message = error.what();
    }
    if (record.ok) writeOutput(batch.runs / (name + ".csv"), csv);
    writeOutput(batch.runs / (name + ".json"), recordJson(record));
    return record;
}

#if defined(_WIN32)
int duplicate(int fd) { return ::_dup(fd); }
void redirect(int from, int to) { ::_dup2(from, to); }
long long readSome(int fd, char* buffer, std::size_t size) { return ::_read(fd, buffer, static_cast<unsigned>(size)); }
long long writeSome(int fd, const char* buffer, std::size_t size) { return ::_write(fd, buffer, static_cast<unsigned>(size)); }
#else
// Taken close-on-exec: the copy of standard output a batch keeps for its progress must not stay open in the workers it starts.
int duplicate(int fd) { return ::fcntl(fd, F_DUPFD_CLOEXEC, 0); }
void redirect(int from, int to) { ::dup2(from, to); }
// A signal arriving mid-read or mid-write is read or written through, not taken for the pipe's end.
long long readSome(int fd, char* buffer, std::size_t size) {
    ssize_t count = 0;
    do count = ::read(fd, buffer, size);
    while (count < 0 && errno == EINTR);
    return count;
}
long long writeSome(int fd, const char* buffer, std::size_t size) {
    ssize_t count = 0;
    do count = ::write(fd, buffer, size);
    while (count < 0 && errno == EINTR);
    return count;
}
#endif

std::mutex outputLock;
// The batch's own standard output, taken before any row runs: a run may point descriptor 1 at standard error for a moment (partitionPlan.cpp,
// around METIS), and a line another row's thread printed then would go there.
int progressOutput = 1;

void say(const std::string& line) {
    std::lock_guard<std::mutex> lock(outputLock);
    const auto text = line + "\n";
    std::size_t done = 0;
    while (done < text.size()) {
        const auto count = writeSome(progressOutput, text.data() + done, text.size() - done);
        if (count <= 0) return;
        done += static_cast<std::size_t>(count);
    }
}

void announce(const RowRecord& record, std::size_t total) {
    say("Row " + std::to_string(record.row) + " of " + std::to_string(total) + ": " + (record.ok ? "ok" : "failed, " + record.code + ": " + record.message));
}

// The rows run on `jobs` threads of this process, each taking the next row not yet taken: the rows of a model that runs no program or FMU,
// whose runs share nothing.
void runRowsInThreads(const Batch& batch, const std::vector<std::size_t>& pending, std::size_t jobs, const fs::path& scratch, std::vector<RowRecord>& finished) {
    std::atomic<std::size_t> next{0};
    std::mutex finishedLock;
    std::optional<Refusal> fatal;
    const auto work = [&] {
        while (true) {
            {
                std::lock_guard<std::mutex> lock(finishedLock);
                if (fatal) return;
            }
            const auto at = next++;
            if (at >= pending.size()) return;
            try {
                auto record = runRow(batch, pending[at], scratch);
                announce(record, batch.rows.size());
                std::lock_guard<std::mutex> lock(finishedLock);
                finished.push_back(std::move(record));
            } catch (const Refusal& refusal) {
                std::lock_guard<std::mutex> lock(finishedLock);
                if (!fatal) fatal = refusal;
                return;
            }
        }
    };
    const auto threads = std::min(jobs, pending.size());
    if (threads <= 1) {
        work();
    } else {
        std::vector<std::thread> running;
        for (std::size_t index = 0; index < threads; ++index) running.emplace_back(work);
        for (auto& thread : running) thread.join();
    }
    if (fatal) throw *fatal;
}

// The rows run in `jobs` processes of this engine (batch --batch-worker), each handed a row at a time: the rows of a model with programs or
// FMUs, which keep state in the process (a Python interpreter, a loaded FMU) and cannot share it. A process that ends during a row (a
// program that crashed it) leaves that row failed with RUN_CRASHED, and another process takes the rows left.
void runRowsInWorkers(const Batch& batch, const Arguments& arguments, const std::vector<std::size_t>& pending, std::size_t jobs, std::vector<RowRecord>& finished) {
    std::vector<std::string> command{executablePath().string()};
    for (int index = 1; index < arguments.argc; ++index) {
        const std::string token = arguments.argv[index];
        if (token == "--jobs") {
            ++index;
            continue;
        }
        command.push_back(token);
    }
    command.push_back("--batch-worker");
    std::atomic<std::size_t> next{0};
    std::mutex finishedLock, startLock;
    std::optional<Refusal> fatal;
    // One start at a time: a program started while another's pipes are being made would hold them open too.
    const auto start = [&] {
        std::lock_guard<std::mutex> lock(startLock);
        return std::make_unique<ChildProcess>(std::vector<std::vector<std::string>>{command}, std::vector<std::pair<std::string, std::string>>{}, true);
    };
    const auto work = [&] {
        std::unique_ptr<ChildProcess> worker;
        try {
            while (true) {
                {
                    std::lock_guard<std::mutex> lock(finishedLock);
                    if (fatal) break;
                }
                const auto at = next++;
                if (at >= pending.size()) break;
                const auto row = pending[at];
                std::string reply;
                bool answered = false;
                // A worker that ended while it waited (killed between rows) cannot be handed the row: another is started for it, once.
                for (int attempt = 0; attempt < 2; ++attempt) {
                    if (!worker) worker = start();
                    try {
                        worker->writeFrame(std::to_string(row));
                    } catch (const std::exception&) {
                        worker.reset();
                        continue;
                    }
                    try {
                        answered = worker->readFrame(reply, ChildProcess::noLimit);
                    } catch (const std::exception&) {
                        answered = false;
                    }
                    break;
                }
                std::optional<RowRecord> record;
                if (answered && reply == std::to_string(row)) {
                    record = readRecord(batch.runs, row, batch.width, batch.summary.size());
                } else if (answered && reply.rfind("refused ", 0) == 0) {
                    // The worker could not write the row's files: the batch ends, as it would here.
                    const auto parsed = jsonText::parse(reply.substr(8));
                    throw Refusal(jsonText::stringOf(parsed.member("code")), jsonText::stringOf(parsed.member("message")), parsed.member("values") ? *parsed.member("values") : Value::object(), exitFailed);
                }
                // A worker that did not answer has ended (or cannot be trusted to go on): the next row gets a new one, so a row is never
                // taken for crashed because the one before it brought its process down.
                std::string lastSaid;
                if (!answered && worker) {
                    std::istringstream lines(worker->diagnostics());
                    for (std::string line; std::getline(lines, line);) if (!jsonText::trim(line).empty()) lastSaid = jsonText::trim(line);
                    worker.reset();
                }
                // A worker that ended after writing the row's files whole (they are written atomically) but before answering ran it.
                if (!record) record = readRecord(batch.runs, row, batch.width, batch.summary.size());
                // A record of RUN_CRASHED left by an earlier batch is not this row's outcome: it runs again (batchCommand), and a worker that
                // ended again leaves a new one.
                if (record && !answered && record->code == "RUN_CRASHED") record.reset();
                if (!record) {
                    std::error_code ignored;
                    fs::remove(batch.runs / (rowName(row, batch.width) + ".csv"), ignored);
                    RowRecord crashed;
                    crashed.row = row;
                    crashed.code = "RUN_CRASHED";
                    // What it said last on its standard error, when it said anything.
                    crashed.message = "The process running this row ended before it finished" + (lastSaid.empty() ? std::string(".") : ": " + lastSaid);
                    writeOutput(batch.runs / (rowName(row, batch.width) + ".json"), recordJson(crashed));
                    record = crashed;
                    worker.reset();
                }
                announce(*record, batch.rows.size());
                std::lock_guard<std::mutex> lock(finishedLock);
                finished.push_back(std::move(*record));
            }
        } catch (const Refusal& refusal) {
            std::lock_guard<std::mutex> lock(finishedLock);
            if (!fatal) fatal = refusal;
        } catch (const std::exception& error) {
            std::lock_guard<std::mutex> lock(finishedLock);
            if (!fatal) fatal = Refusal("ENGINE_FAILURE", error.what(), valuesOf({{"reason", error.what()}}), exitFailed);
        }
        if (worker) {
            // An empty frame: the worker ends. Its end is waited for (readFrame gives false when its output closes).
            try {
                worker->writeFrame("");
                std::string ignored;
                while (worker->readFrame(ignored, std::chrono::milliseconds(60000))) {
                }
            } catch (const std::exception&) {
            }
        }
    };
    const auto threads = std::min(jobs, pending.size());
    std::vector<std::thread> running;
    for (std::size_t index = 0; index < threads; ++index) running.emplace_back(work);
    for (auto& thread : running) thread.join();
    if (fatal) throw *fatal;
}

// ---- The worker's side ------------------------------------------------------------------------------------------------------------------


bool readExactly(int fd, char* buffer, std::size_t size) {
    std::size_t done = 0;
    while (done < size) {
        const auto count = readSome(fd, buffer + done, size - done);
        if (count <= 0) return false;
        done += static_cast<std::size_t>(count);
    }
    return true;
}

bool writeFrame(int fd, const std::string& payload) {
    const auto size = static_cast<std::uint32_t>(payload.size());
    std::string frame{static_cast<char>((size >> 24) & 0xff), static_cast<char>((size >> 16) & 0xff), static_cast<char>((size >> 8) & 0xff), static_cast<char>(size & 0xff)};
    frame += payload;
    std::size_t done = 0;
    while (done < frame.size()) {
        const auto count = writeSome(fd, frame.data() + done, frame.size() - done);
        if (count <= 0) return false;
        done += static_cast<std::size_t>(count);
    }
    return true;
}

// Rows handed over standard input, a frame each (a 4-byte big-endian length, then the row's number), each answered when its files are
// written; an empty frame, or the input's end, ends it. What anything in the process writes to standard output (a program's print) goes to
// standard error instead, so the answers are never mixed with it.
[[noreturn]] void workOnRows(const Batch& batch) {
    std::cout.flush();
    const int answers = duplicate(1);
    redirect(2, 1);
#if defined(_WIN32)
    ::_setmode(answers, _O_BINARY);
    ::SetStdHandle(STD_OUTPUT_HANDLE, ::GetStdHandle(STD_ERROR_HANDLE));
#endif
    const auto scratch = temporaryDirectory();
    while (true) {
        char header[4];
        if (!readExactly(0, header, 4)) break;
        const std::uint32_t size = (static_cast<std::uint32_t>(static_cast<unsigned char>(header[0])) << 24) | (static_cast<std::uint32_t>(static_cast<unsigned char>(header[1])) << 16) |
            (static_cast<std::uint32_t>(static_cast<unsigned char>(header[2])) << 8) | static_cast<std::uint32_t>(static_cast<unsigned char>(header[3]));
        if (size == 0 || size > 32) break;
        std::string payload(size, '\0');
        if (!readExactly(0, payload.data(), size)) break;
        const auto row = wholeNumber(payload, 1);
        if (!row || *row > batch.rows.size()) break;
        // The test's stand-in for a program that brings its process down (tests/engine/batchRuns.mjs).
        if (const char* ending = std::getenv("KONJUGATE_BATCH_TEST_END_AT_ROW"); ending && payload == ending) std::_Exit(134);
        std::string answer = payload;
        try {
            runRow(batch, *row, scratch);
            // The test's stand-in for a process brought down after its row's files are written, before it answers.
            if (const char* ending = std::getenv("KONJUGATE_BATCH_TEST_END_AFTER_ROW"); ending && payload == ending) std::_Exit(134);
        } catch (const Refusal& refusal) {
            auto object = Value::object();
            object.set("code", Value::ofString(refusal.code));
            object.set("message", Value::ofString(refusal.what()));
            object.set("values", refusal.values);
            answer = "refused " + jsonText::stringify(object);
        }
        if (!writeFrame(answers, answer)) break;
    }
    std::error_code ignored;
    fs::remove_all(scratch, ignored);
    finish(0);
}

// How many rows run at once when --jobs is not given: the processors this process may use. On Linux, those its affinity allows (a SLURM
// job's or a container's CPUs, not the node's) and no more than its cgroup's CPU quota: std::thread::hardware_concurrency counts the whole
// computer, and a 4-CPU job on a 128-core node would start 128 runs (and their memory). Elsewhere, the computer's.
std::size_t availableProcessors() {
    std::size_t count = std::max(1u, std::thread::hardware_concurrency());
#if defined(__linux__)
    cpu_set_t set;
    CPU_ZERO(&set);
    if (::sched_getaffinity(0, sizeof set, &set) == 0) {
        if (const int allowed = CPU_COUNT(&set); allowed > 0) count = std::min<std::size_t>(count, static_cast<std::size_t>(allowed));
    }
    const auto firstLine = [](const fs::path& path) {
        std::ifstream stream(path);
        std::string line;
        std::getline(stream, line);
        return line;
    };
    // The quota over the period, rounded up: cgroup v2's cpu.max ("max 100000" when there is none), else v1's cfs files.
    const auto limitBy = [&](double quota, double period) {
        if (quota > 0 && period > 0) count = std::min<std::size_t>(count, std::max<std::size_t>(1, static_cast<std::size_t>(std::ceil(quota / period))));
    };
    std::vector<fs::path> v2{"/sys/fs/cgroup/cpu.max"};
    {
        std::ifstream cgroups("/proc/self/cgroup");
        for (std::string line; std::getline(cgroups, line);) {
            if (line.rfind("0::", 0) == 0 && line.size() > 3) v2.insert(v2.begin(), fs::path("/sys/fs/cgroup") / fs::path(line.substr(3)).relative_path() / "cpu.max");
        }
    }
    bool found = false;
    for (const auto& path : v2) {
        std::istringstream words(firstLine(path));
        std::string quota;
        double period = 0;
        if (!(words >> quota >> period)) continue;
        found = true;
        if (quota != "max") limitBy(std::strtod(quota.c_str(), nullptr), period);
        break;
    }
    if (!found) {
        for (const auto* folder : {"/sys/fs/cgroup/cpu", "/sys/fs/cgroup/cpu,cpuacct"}) {
            const auto quota = firstLine(fs::path(folder) / "cpu.cfs_quota_us");
            const auto period = firstLine(fs::path(folder) / "cpu.cfs_period_us");
            if (quota.empty() || period.empty()) continue;
            limitBy(std::strtod(quota.c_str(), nullptr), std::strtod(period.c_str(), nullptr));
            break;
        }
    }
#endif
    return count;
}

// ---- The commands -----------------------------------------------------------------------------------------------------------------------

[[noreturn]] void batchCommand(const Arguments& arguments) {
    auto batch = prepareBatch(arguments);
    if (arguments.switches.contains("batch-worker")) workOnRows(batch);
    std::size_t jobs = availableProcessors();
    if (const auto given = arguments.value("jobs")) {
        const auto parsed = wholeNumber(*given, 1);
        if (!parsed || *parsed > 4096) refuse("INVALID_USAGE", "--jobs takes a whole number from 1, not \"" + *given + "\". Usage: " + batchUsage(), valuesOf({{"option", "--jobs"}}), exitUsage);
        jobs = *parsed;
    }

    // The folder: a batch already there must be this one (the same project, table, configuration, summary and engine), and then only
    // its rows not yet there are run.
    makeFolder(batch.runs);
    const auto batchFile = batch.outputDirectory / "batch.json";
    if (const auto existing = identityOf(batchFile)) {
        if (jsonText::stringify(*existing) != jsonText::stringify(batch.identity)) {
            const auto field = firstDifference(*existing, batch.identity);
            refuse("BATCH_MISMATCH", "The folder \"" + batch.outputDirectory.string() + "\" holds another batch (its " + field + " differs): give another --output-dir.",
                valuesOf({{"path", batch.outputDirectory.string()}, {"field", field}}), exitInvalidInput);
        }
    } else {
        std::error_code error;
        if (!fs::is_empty(batch.runs, error)) {
            refuse("BATCH_MISMATCH", "The folder \"" + batch.outputDirectory.string() + "\" holds runs but no batch.json: give another --output-dir.",
                valuesOf({{"path", batch.outputDirectory.string()}, {"field", "batch.json"}}), exitInvalidInput);
        }
    }
    sweepHalfWritten(batch.runs);
    writeOutput(batch.outputDirectory / "parameters.csv", parametersCsv(batch.columns, batch.cells));
    const auto rows = rowsOf(batch);
    std::vector<RowRecord> finished;
    std::vector<std::size_t> pending;
    // A row whose process ended under it (RUN_CRASHED: killed from outside, out of memory) says nothing about the row, so it runs again; a
    // row that failed by itself (an invalid model, a run that stopped) is kept as it failed.
    for (const auto row : rows) {
        if (auto record = readRecord(batch.runs, row, batch.width, batch.summary.size()); record && record->code != "RUN_CRASHED") finished.push_back(std::move(*record));
        else pending.push_back(row);
    }
    writeOutput(batchFile, batchJson(batch.identity, batch.slice, finished, batch.width));

    const bool inProcesses = batch.implementations || std::getenv("KONJUGATE_BATCH_PROCESSES") != nullptr;
    const auto used = std::max<std::size_t>(1, std::min(jobs, pending.size()));
    std::cout.flush();
    if (const int kept = duplicate(1); kept >= 0) progressOutput = kept;
    std::ostringstream opening;
    opening << "Batch of " << batch.rows.size() << " row" << (batch.rows.size() == 1 ? "" : "s") << " of \"" << batch.projectPath << "\" with configuration \""
            << batch.configurationName << "\" for " << jsonText::numberText(batch.targetTime) << "s of simulated time";
    if (batch.slice) opening << ", slice " << batch.slice->first << "/" << batch.slice->second << " (" << rows.size() << " rows)";
    opening << ": " << finished.size() << " already there, " << pending.size() << " to run";
    if (!pending.empty()) opening << " on " << used << (inProcesses && used > 1 ? " processes" : (used == 1 ? " job" : " jobs"));
    opening << ".";
    say(opening.str());

    if (!pending.empty()) {
        if (inProcesses && used > 1) {
            runRowsInWorkers(batch, arguments, pending, used, finished);
        } else {
            const auto scratch = temporaryDirectory();
            struct Cleanup {
                fs::path path;
                ~Cleanup() { std::error_code ignored; fs::remove_all(path, ignored); }
            } cleanup{scratch};
            runRowsInThreads(batch, pending, used, scratch, finished);
            std::error_code ignored;
            fs::remove_all(scratch, ignored);
        }
    }
    std::sort(finished.begin(), finished.end(), [](const RowRecord& left, const RowRecord& right) { return left.row < right.row; });
    writeOutput(batch.outputDirectory / "summary.csv", summaryCsv(batch.columns, batch.summaryHeaders, batch.cells, finished));
    writeOutput(batchFile, batchJson(batch.identity, batch.slice, finished, batch.width));
    const auto failed = std::count_if(finished.begin(), finished.end(), [](const RowRecord& record) { return !record.ok; });
    const auto succeeded = finished.size() - static_cast<std::size_t>(failed);
    say("Wrote " + (batch.outputDirectory / "summary.csv").string() + " and " + batchFile.string() + ": " + std::to_string(succeeded) + " row" + (succeeded == 1 ? "" : "s") +
        " ok, " + std::to_string(failed) + " failed.");
    finish(failed ? 1 : 0);
}

[[noreturn]] void mergeCommand(const Arguments& arguments) {
    const fs::path output = *arguments.value("output-dir");
    std::optional<Value> identity;
    std::string parameters;
    for (const auto& directory : arguments.positionals) {
        const auto found = identityOf(fs::path(directory) / "batch.json");
        if (!found || !found->isObject()) {
            refuse("BATCH_NOT_FOUND", "\"" + directory + "\" holds no batch (no readable batch.json).", valuesOf({{"path", directory}}), exitInvalidInput);
        }
        if (!identity) {
            identity = *found;
            try {
                parameters = readWholeFile(fs::path(directory) / "parameters.csv");
            } catch (const std::exception& error) {
                refuse("BATCH_NOT_FOUND", "\"" + directory + "\" holds no parameters.csv.", valuesOf({{"path", directory}}), exitInvalidInput);
            }
        } else if (jsonText::stringify(*found) != jsonText::stringify(*identity)) {
            const auto field = firstDifference(*identity, *found);
            refuse("BATCH_MISMATCH", "\"" + directory + "\" holds another batch than \"" + arguments.positionals.front() + "\" (its " + field + " differs).",
                valuesOf({{"path", directory}, {"field", field}}), exitInvalidInput);
        }
    }
    if (const auto existing = identityOf(output / "batch.json"); existing && jsonText::stringify(*existing) != jsonText::stringify(*identity)) {
        const auto field = firstDifference(*existing, *identity);
        refuse("BATCH_MISMATCH", "The folder \"" + output.string() + "\" holds another batch (its " + field + " differs): give another --output-dir.",
            valuesOf({{"path", output.string()}, {"field", field}}), exitInvalidInput);
    }
    const auto* rowsValue = identity->member("rows");
    const auto* columnsValue = identity->member("columns");
    const auto* summaryValue = identity->member("summary");
    if (!rowsValue || !rowsValue->isNumber() || !columnsValue || !columnsValue->isArray() || !summaryValue || !summaryValue->isArray()) {
        refuse("BATCH_NOT_FOUND", "\"" + arguments.positionals.front() + "\" holds a batch.json this engine cannot read.", valuesOf({{"path", arguments.positionals.front()}}), exitInvalidInput);
    }
    // A batch.json is read from folders anyone may have written: its row count a whole number a batch can have, its names text.
    const double rowsNumber = rowsValue->number;
    const bool namesText = std::all_of(columnsValue->items.begin(), columnsValue->items.end(), [](const Value& item) { return item.isString(); })
        && std::all_of(summaryValue->items.begin(), summaryValue->items.end(), [](const Value& item) { return item.isString(); });
    if (!std::isfinite(rowsNumber) || rowsNumber < 1 || rowsNumber > static_cast<double>(maximumRows) || std::floor(rowsNumber) != rowsNumber || !namesText) {
        refuse("BATCH_NOT_FOUND", "\"" + arguments.positionals.front() + "\" holds a batch.json this engine cannot read.", valuesOf({{"path", arguments.positionals.front()}}), exitInvalidInput);
    }
    const auto total = static_cast<std::size_t>(rowsNumber);
    const auto width = digitsOf(total);
    std::vector<std::string> columns, outputs;
    for (const auto& column : columnsValue->items) columns.push_back(column.text);
    for (const auto& summaryOutput : summaryValue->items) outputs.push_back(summaryOutput.text);
    // The rows' values as parameters.csv holds them, the text summary.csv repeats.
    std::vector<std::vector<std::string>> cells;
    try {
        const auto records = csvRecords(parameters);
        if (records.size() != total + 1) throw std::runtime_error("it does not hold a line per row");
        for (std::size_t line = 1; line < records.size(); ++line) {
            if (records[line].size() != columns.size() + 1) throw std::runtime_error("a line does not hold a value per column");
            cells.emplace_back(records[line].begin() + 1, records[line].end());
        }
    } catch (const std::exception& error) {
        refuse("BATCH_NOT_FOUND", "The parameters.csv of \"" + arguments.positionals.front() + "\" cannot be read: " + error.what() + ".",
            valuesOf({{"path", arguments.positionals.front()}}), exitInvalidInput);
    }

    // A row's file, or a refusal naming the folder it cannot be read from.
    const auto readRowFile = [&](const fs::path& path, std::size_t row, const std::string& directory) {
        try {
            return readWholeFile(path);
        } catch (const std::exception& error) {
            refuse("BATCH_NOT_FOUND", "Row " + std::to_string(row) + " of \"" + directory + "\" cannot be read: " + error.what() + ".",
                valuesOf({{"row", std::to_string(row)}, {"path", directory}}), exitInvalidInput);
        }
    };
    // Where rows come from: each folder's runs/, and the output folder's own (a merge into a folder of the batch, or into an earlier merge).
    struct Source {
        fs::path runs;
        std::string name;
        bool output = false;
    };
    std::vector<Source> sources;
    bool outputListed = false;
    for (const auto& directory : arguments.positionals) {
        if (directory != arguments.positionals.front()) {
            std::string others;
            try {
                others = readWholeFile(fs::path(directory) / "parameters.csv");
            } catch (const std::exception&) {
                refuse("BATCH_NOT_FOUND", "\"" + directory + "\" holds no parameters.csv.", valuesOf({{"path", directory}}), exitInvalidInput);
            }
            if (others != parameters) {
                refuse("BATCH_MISMATCH", "\"" + directory + "\" holds another batch than \"" + arguments.positionals.front() + "\" (its parameters.csv differs).",
                    valuesOf({{"path", directory}, {"field", "parameters.csv"}}), exitInvalidInput);
            }
        }
        std::error_code error;
        const bool same = fs::equivalent(fs::path(directory) / "runs", output / "runs", error);
        outputListed = outputListed || same;
        sources.push_back({fs::path(directory) / "runs", directory, same});
    }
    if (!outputListed) sources.push_back({output / "runs", output.string(), true});
    // Each folder's runs/ is listed once, and only the rows it holds are read: a thousand slices of a million rows each hold a thousandth,
    // and asking every folder for every row would be a billion looks on a cluster's shared disk.
    const auto rowsIn = [&](const fs::path& runs) {
        std::vector<std::size_t> rows;
        std::error_code error;
        for (fs::directory_iterator entry(runs, error), end; !error && entry != end; entry.increment(error)) {
            const auto file = entry->path().filename().string();
            if (file.size() != 4 + width + 5 || file.rfind("row-", 0) != 0 || file.compare(4 + width, 5, ".json") != 0) continue;
            const auto digits = file.substr(4, width);
            if (!std::all_of(digits.begin(), digits.end(), [](char c) { return c >= '0' && c <= '9'; })) continue;
            const auto row = static_cast<std::size_t>(std::stoull(digits));
            if (row >= 1 && row <= total && rowName(row, width) == file.substr(0, 4 + width)) rows.push_back(row);
        }
        return rows;
    };
    struct Candidate {
        std::size_t source;
        RowRecord record;
    };
    std::map<std::size_t, std::vector<Candidate>> candidates;
    for (std::size_t index = 0; index < sources.size(); ++index) {
        for (const auto row : rowsIn(sources[index].runs)) {
            if (auto record = readRecord(sources[index].runs, row, width, outputs.size())) candidates[row].push_back({index, std::move(*record)});
        }
    }

    // Each row's outcome: one that ran (ok) over a process that ended under it (RUN_CRASHED, which says nothing about the row); rows that ran,
    // or failed by themselves, must be the same wherever they are. Every folder is compared first, and only then is anything copied: a
    // conflict found on any row leaves the output folder as it was, with no rows of a merge that did not happen.
    std::vector<std::pair<fs::path, fs::path>> copies;  // from, to
    std::map<std::size_t, RowRecord> merged;
    for (auto& [row, found] : candidates) {
        const auto name = rowName(row, width);
        const auto crashed = [](const Candidate& candidate) { return !candidate.record.ok && candidate.record.code == "RUN_CRASHED"; };
        std::vector<const Candidate*> ran, failed, ended;
        for (const auto& candidate : found) (candidate.record.ok ? ran : crashed(candidate) ? ended : failed).push_back(&candidate);
        const auto conflict = [&](const Candidate& one, const Candidate& other) {
            const auto& a = sources[one.source];
            const auto& b = sources[other.source];
            const auto& outside = a.output ? b : a;
            if (a.output || b.output) {
                refuse("BATCH_CONFLICT", "Row " + std::to_string(row) + " differs between \"" + outside.name + "\" and \"" + output.string() + "\".",
                    valuesOf({{"row", std::to_string(row)}, {"path", outside.name}}), exitInvalidInput);
            }
            refuse("BATCH_CONFLICT", "Row " + std::to_string(row) + " differs between the folders merged.", valuesOf({{"row", std::to_string(row)}, {"path", b.name}}), exitInvalidInput);
        };
        if (!ran.empty() && !failed.empty()) conflict(*ran.front(), *failed.front());
        const auto& group = !ran.empty() ? ran : !failed.empty() ? failed : ended;
        // The output folder's own copy when it has one (nothing to copy), else the first folder's.
        const Candidate* chosen = group.front();
        for (const auto* candidate : group) if (sources[candidate->source].output) { chosen = candidate; break; }
        if (&group != &ended) {
            for (const auto* candidate : group) {
                if (candidate == chosen) continue;
                for (const auto& extension : {std::string(".csv"), std::string(".json")}) {
                    if (extension == ".csv" && !chosen->record.ok) continue;
                    const auto& from = sources[candidate->source];
                    const auto& to = sources[chosen->source];
                    if (readRowFile(from.runs / (name + extension), row, from.name) != readRowFile(to.runs / (name + extension), row, to.name)) conflict(*chosen, *candidate);
                }
            }
        }
        if (!sources[chosen->source].output) {
            for (const auto& extension : {std::string(".csv"), std::string(".json")}) {
                if (extension == ".csv" && !chosen->record.ok) continue;
                copies.emplace_back(sources[chosen->source].runs / (name + extension), output / "runs" / (name + extension));
            }
        }
        merged[row] = chosen->record;
    }
    makeFolder(output / "runs");
    for (const auto& [from, to] : copies) writeOutput(to, readRowFile(from, 0, from.parent_path().parent_path().string()));
    std::vector<RowRecord> records;
    for (auto& [row, record] : merged) records.push_back(std::move(record));
    writeOutput(output / "parameters.csv", parameters);
    writeOutput(output / "summary.csv", summaryCsv(columns, outputs, cells, records));
    writeOutput(output / "batch.json", batchJson(*identity, std::nullopt, records, width));
    const auto failed = std::count_if(records.begin(), records.end(), [](const RowRecord& record) { return !record.ok; });
    const auto missing = total - records.size();
    std::cout << "Merged " << arguments.positionals.size() << " folder" << (arguments.positionals.size() == 1 ? "" : "s") << " into " << output.string() << ": "
              << records.size() - static_cast<std::size_t>(failed) << " ok, " << failed << " failed, " << missing << " of " << total << " rows missing." << std::endl;
    if (missing) std::cerr << "BATCH_INCOMPLETE: " << missing << " of " << total << " rows are in none of the folders; run the batch into \"" << output.string() << "\" to run them." << std::endl;
    finish(failed || missing ? 1 : 0);
}

[[noreturn]] void designCommand(const Arguments& arguments) {
    const auto design = readDesign(arguments);
    const auto points = sampling::samplingPoints(design.ranges, design.samples, design.seed);
    auto list = Value::array();
    for (const auto& point : points) {
        auto object = Value::object();
        for (std::size_t dimension = 0; dimension < design.ranges.size(); ++dimension) object.set(design.ranges[dimension].key, Value::ofNumber(point[dimension]));
        list.items.push_back(std::move(object));
    }
    std::cout << jsonText::stringify(list) << '\n';
    finish(0);
}

}

bool isBatchCommand(int argc, char** argv) {
    if (argc < 2) return false;
    const std::string command = argv[1];
    return command == "batch" || command == "batch-merge" || command == "designPoints";
}

void runBatchCommand(int argc, char** argv) {
    try {
        const auto arguments = parseArguments(argc, argv);
        if (arguments.command == "batch") batchCommand(arguments);
        if (arguments.command == "batch-merge") mergeCommand(arguments);
        designCommand(arguments);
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

}
