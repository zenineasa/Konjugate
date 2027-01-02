/* Copyright © 2027 Zenin Easa Panthakkalakath */

// The document's preparation (include/documentPreparation.hpp): each step a port of the app's JavaScript it replaces, in the same order, on a
// document held as JSON.parse holds it (jsonText), so the prepared document is JSON.stringify's to the byte. Where the JavaScript builds an
// object afresh its keys are in the order it gives them; where it changes one in place, or spreads one, a key already there keeps its place
// and a new one goes last. tests/engine/documentPreparation.mjs holds every step to the JavaScript, example by example and fixture by fixture.
// Each function names the one it ports; a JavaScript `undefined` is a member left out.

#include "documentPreparation.hpp"
#include "messageArguments.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <memory>
#include <regex>
#include <set>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace konjugate {
namespace {

using jsonText::Value;
using Kind = Value::Kind;

const std::string arraysRequirement = "relationshipArrays";
const std::string algebraicRequirement = "algebraicStates";
const std::string rootPortSignalsRequirement = "rootPortSignals";
const std::string arraysSentinelName = "Needs a newer Konjugate (2.4 or later): relationship arrays";
const std::string algebraicSentinelName = "Needs a newer Konjugate (3.2 or later): algebraic states";

// ---- JavaScript, as the ported code reads values ------------------------------------------------------------------------------------

// `value?.[key]`: the member of an object, or undefined (nullptr).
const Value* get(const Value* value, std::string_view key) { return value && value->isObject() ? value->member(key) : nullptr; }
Value* get(Value* value, std::string_view key) { return value && value->isObject() ? value->member(key) : nullptr; }
bool nullish(const Value* value) { return !value || value->kind == Kind::null; }
// `value ?? fallback`.
const Value* orElse(const Value* value, const Value* fallback) { return nullish(value) ? fallback : value; }
bool isText(const Value* value, std::string_view text) { return value && value->isString() && value->text == text; }
bool isArray(const Value* value) { return value && value->isArray(); }
bool isObject(const Value* value) { return value && value->isObject(); }
// `(value ?? [])` read as a list: an array's items, or none.
const std::vector<Value>& itemsOf(const Value* value) {
    static const std::vector<Value> none;
    return value && value->isArray() ? value->items : none;
}
std::vector<Value>* mutableItems(Value* value) { return value && value->isArray() ? &value->items : nullptr; }
// `String(value ?? '')`.
std::string textOrEmpty(const Value* value) { return nullish(value) ? std::string() : jsonText::stringOf(value); }
// `${value}`.
std::string templateText(const Value* value) { return jsonText::stringOf(value); }
bool isSafeInteger(const Value* value) {
    if (!value || !value->isNumber()) return false;
    const double number = value->number;
    return std::isfinite(number) && std::trunc(number) == number && std::fabs(number) <= 9007199254740991.0;
}
bool isFiniteNumber(const Value* value) { return value && value->isNumber() && std::isfinite(value->number); }

// Number(text), as StringToNumber reads it.
double numberOfText(const std::string& given) {
    const auto text = jsonText::trim(given);
    if (text.empty()) return 0;
    if (text == "Infinity" || text == "+Infinity") return std::numeric_limits<double>::infinity();
    if (text == "-Infinity") return -std::numeric_limits<double>::infinity();
    if (text.size() > 2 && text[0] == '0' && (text[1] == 'x' || text[1] == 'X' || text[1] == 'o' || text[1] == 'O' || text[1] == 'b' || text[1] == 'B')) {
        const int base = text[1] == 'x' || text[1] == 'X' ? 16 : text[1] == 'o' || text[1] == 'O' ? 8 : 2;
        double number = 0;
        for (std::size_t index = 2; index < text.size(); ++index) {
            const char character = text[index];
            int digit = -1;
            if (character >= '0' && character <= '9') digit = character - '0';
            else if (character >= 'a' && character <= 'f') digit = character - 'a' + 10;
            else if (character >= 'A' && character <= 'F') digit = character - 'A' + 10;
            if (digit < 0 || digit >= base) return std::numeric_limits<double>::quiet_NaN();
            number = number * base + digit;
        }
        return number;
    }
    if (!jsonText::isDecimalLiteral(text)) return std::numeric_limits<double>::quiet_NaN();
    return std::strtod(text.c_str(), nullptr);
}

// Number(value).
double numberOf(const Value* value) {
    if (!value) return std::numeric_limits<double>::quiet_NaN();
    switch (value->kind) {
    case Kind::null: return 0;
    case Kind::boolean: return value->boolean ? 1 : 0;
    case Kind::number: return value->number;
    case Kind::string: return numberOfText(value->text);
    case Kind::array: return numberOfText(jsonText::stringOf(value));
    case Kind::object: return std::numeric_limits<double>::quiet_NaN();
    }
    return std::numeric_limits<double>::quiet_NaN();
}

// A value as a Map or Set key (SameValueZero): the same key for the same number or text, and an object only for itself.
std::string keyOf(const Value* value) {
    if (!value) return "u";
    switch (value->kind) {
    case Kind::null: return "z";
    case Kind::boolean: return value->boolean ? "t" : "f";
    case Kind::number: return "n" + jsonText::numberText(value->number);
    case Kind::string: return "s" + value->text;
    default: return "o" + std::to_string(reinterpret_cast<std::uintptr_t>(value));
    }
}
// The key of Number(value), as a Map keyed by state ids is.
std::string numberKey(const Value* value) { return "n" + jsonText::numberText(numberOf(value)); }

// `a === b`.
bool same(const Value* left, const Value* right) { return jsonText::strictlyEqual(left, right); }
bool includesText(const Value* list, std::string_view text) {
    for (const auto& item : itemsOf(list)) if (isText(&item, text)) return true;
    return false;
}

Value text(const std::string& value) { return Value::ofString(value); }
Value number(double value) { return Value::ofNumber(value); }

// Object.entries order rebuilt by assignment (`result[key] = value`), which takes no `__proto__` as a key of its own.
bool ownKey(const std::string& key) { return key != "__proto__"; }

// JSON with every object's keys in one order, for telling two values alike (canonicalJson, src/relationshipArrays.mjs). Only its
// equality is ever used; nullptr (undefined) is a text no value gives.
void canonicalInto(const Value* value, std::string& out) {
    if (!value) {
        out += "\x01undefined";
        return;
    }
    switch (value->kind) {
    case Kind::array:
        out += '[';
        for (std::size_t index = 0; index < value->items.size(); ++index) {
            if (index) out += ',';
            canonicalInto(&value->items[index], out);
        }
        out += ']';
        return;
    case Kind::object: {
        std::vector<const std::pair<std::string, Value>*> members;
        for (const auto& member : value->members) members.push_back(&member);
        std::sort(members.begin(), members.end(), [](const auto* left, const auto* right) { return left->first < right->first; });
        out += '{';
        for (std::size_t index = 0; index < members.size(); ++index) {
            if (index) out += ',';
            out += jsonText::quoted(members[index]->first);
            out += ':';
            canonicalInto(&members[index]->second, out);
        }
        out += '}';
        return;
    }
    default:
        out += jsonText::stringify(*value);
    }
}
std::string canonicalJson(const Value* value) {
    std::string out;
    canonicalInto(value, out);
    return out;
}

// walk (src/relationshipArrays.mjs): every value that is not an array or an object, with the key it is under (an array's items under the
// array's key).
void walkLeaves(const Value& value, const std::function<void(const Value&, const std::string&)>& visit, const std::string& key = "") {
    if (value.isArray()) {
        for (const auto& item : value.items) walkLeaves(item, visit, key);
    } else if (value.isObject()) {
        for (const auto& [name, item] : value.members) walkLeaves(item, visit, name);
    } else {
        visit(value, key);
    }
}

bool endsWith(const std::string& text, std::string_view suffix) {
    return text.size() >= suffix.size() && text.compare(text.size() - suffix.size(), suffix.size(), suffix) == 0;
}

// collectEntityIds (src/graphClipboard.mjs): every number under an `id` key.
void collectEntityIds(const Value& value, const std::function<void(double)>& found) {
    if (value.isArray()) {
        for (const auto& item : value.items) collectEntityIds(item, found);
    } else if (value.isObject()) {
        for (const auto& [key, child] : value.members) {
            if (key == "id" && child.isNumber()) found(child.number);
            else collectEntityIds(child, found);
        }
    }
}

// Math.max over numbers as JavaScript takes them: NaN wins.
double jsMax(double left, double right) {
    if (std::isnan(left) || std::isnan(right)) return std::numeric_limits<double>::quiet_NaN();
    return std::max(left, right);
}

// ---- Relationship arrays' members (src/relationshipArrays.mjs) ---------------------------------------------------------------------

const std::regex memberToken("^member\\+([1-9][0-9]*)$");
const std::regex endStateToken("^(source|target)\\.([a-z][A-Za-z0-9]*)$");

double memberCount(const Value* members) {
    if (isText(get(members, "pattern"), "pairs")) return static_cast<double>(itemsOf(get(members, "pairs")).size());
    const double n = static_cast<double>(itemsOf(get(get(members, "nodes"), "list")).size());
    return isText(get(members, "pattern"), "orderedPairs") ? n * (n - 1) : n * (n - 1) / 2;
}

double memberIdAt(const Value& record, double index) {
    const auto* ids = get(&record, "memberIds");
    if (const auto* list = get(ids, "list"); isArray(list)) {
        const auto at = static_cast<std::size_t>(index);
        return at < list->items.size() ? numberOf(&list->items[at]) : std::numeric_limits<double>::quiet_NaN();
    }
    return numberOf(get(ids, "first")) + numberOf(get(ids, "step")) * index;
}

// largestArrayId: its last member's id plus the largest "member+k" of its definition.
double largestArrayId(const Value& record) {
    double offset = 0;
    if (const auto* definition = get(&record, "definition")) {
        walkLeaves(*definition, [&](const Value& value, const std::string& key) {
            std::smatch match;
            if (value.isString() && (key == "id" || endsWith(key, "Id")) && std::regex_match(value.text, match, memberToken)) {
                offset = jsMax(offset, numberOfText(match[1].str()));
            }
        });
    }
    const double count = memberCount(get(&record, "members"));
    double last = 0;
    if (const auto* list = get(get(&record, "memberIds"), "list"); isArray(list)) {
        for (const auto& id : list->items) last = jsMax(last, numberOf(&id));
    } else if (count != 0 && !std::isnan(count)) {
        last = memberIdAt(record, count - 1);
    }
    return jsMax(numberOf(get(&record, "id")), last + offset);
}

struct Member {
    double index = 0;
    double id = 0;
    const Value* source = nullptr;
    const Value* target = nullptr;
    double sourcePlace = 0;
    double targetPlace = 0;
};

// relationshipArrays.mjs invalid(): an array the project cannot be read with, refused by its code (exit 3 on the command line) with the app's
// sentence, projectFile.document.relationshipArrayInvalid, said in the person's language from its name (PREPARATION_REFUSED); the reason only
// in the English message, as the app kept it for the log.
[[noreturn]] void invalidArray(const Value& record, const std::string& reason) {
    const auto* name = orElse(get(&record, "name"), orElse(get(&record, "id"), nullptr));
    const auto nameText = name ? templateText(name) : std::string("?");
    throw CodedError("relationshipArrayInvalid", "The relationship array \u201c" + nameText + "\u201d cannot be read (" + reason + ").",
        MessageArguments().text("name", nameText).text("messageKey", "projectFile.document.relationshipArrayInvalid"));
}

// arrayMembers: every member in the pattern's order, a hole (a node that is null) skipped with its index counted.
// The most members an array is listed with here: a list of n nodes makes n(n−1) ordered pairs, so a few kilobytes of ids could ask for
// billions (and the memory they take) before anything else looks at it.
constexpr double maximumArrayMembers = 20000000;

std::vector<Member> arrayMembers(const Value& record) {
    std::vector<Member> found;
    const auto* members = get(&record, "members");
    if (const double count = memberCount(members); count > maximumArrayMembers) {
        invalidArray(record, "it has " + jsonText::numberText(count) + " members, more than " + jsonText::numberText(maximumArrayMembers));
    }
    if (isText(get(members, "pattern"), "pairs")) {
        const auto& pairs = itemsOf(get(members, "pairs"));
        for (std::size_t index = 0; index < pairs.size(); ++index) {
            const auto& pair = itemsOf(&pairs[index]);
            const Value* source = pair.size() > 0 ? &pair[0] : nullptr;
            const Value* target = pair.size() > 1 ? &pair[1] : nullptr;
            if (nullish(source) || nullish(target)) continue;
            found.push_back({static_cast<double>(index), memberIdAt(record, static_cast<double>(index)), source, target, 0, 0});
        }
        return found;
    }
    const auto& list = itemsOf(get(get(members, "nodes"), "list"));
    const bool ordered = isText(get(members, "pattern"), "orderedPairs");
    double index = 0;
    for (std::size_t i = 0; i < list.size(); ++i) {
        for (std::size_t j = ordered ? 0 : i + 1; j < list.size(); ++j) {
            if (i == j) continue;
            if (!nullish(&list[i]) && !nullish(&list[j])) {
                found.push_back({index, memberIdAt(record, index), &list[i], &list[j], static_cast<double>(i + 1), static_cast<double>(j + 1)});
            }
            ++index;
        }
    }
    return found;
}

using NodesById = std::unordered_map<std::string, const Value*>;
NodesById nodesById(const Value& document) {
    NodesById byId;
    for (const auto& node : itemsOf(get(&document, "nodes"))) byId[keyOf(get(&node, "id"))] = &node;
    return byId;
}
const Value* nodeWithId(const NodesById& byId, const Value* id) {
    const auto found = byId.find(keyOf(id));
    return found == byId.end() ? nullptr : found->second;
}

// arrayMemberName: the definition's name, else its own in the names column, else the array's with its nodes' places.
Value arrayMemberName(const Value& record, const Member& member) {
    const auto* definition = get(&record, "definition");
    if (definition && definition->isObject() && definition->has("name")) return *definition->member("name");
    const auto& names = itemsOf(get(get(&record, "perMember"), "names"));
    const auto at = static_cast<std::size_t>(member.index);
    if (at < names.size() && !nullish(&names[at])) return names[at];
    const auto name = templateText(get(&record, "name"));
    if (isText(get(get(&record, "members"), "pattern"), "pairs")) return text(name + " " + jsonText::numberText(member.index + 1));
    return text(name + " " + jsonText::numberText(member.sourcePlace) + "\u2013" + jsonText::numberText(member.targetPlace));
}

// expandMember: member `member` as an ordinary relationship (withArrayId false).
Value expandMember(const Value& record, const Member& member, const NodesById& byId) {
    const Value* ends[2] = {nodeWithId(byId, member.source), nodeWithId(byId, member.target)};
    const auto resolve = [&](const Value& value, const std::string& key) -> Value {
        if (!value.isString()) return value;
        if (key == "nodeId" && (value.text == "source" || value.text == "target")) {
            const auto* end = ends[value.text == "source" ? 0 : 1];
            if (!end) invalidArray(record, "a member node is not in the model");
            const auto* id = get(end, "id");
            return id ? *id : Value();
        }
        if (key == "stateId") {
            std::smatch match;
            if (!std::regex_match(value.text, match, endStateToken)) return value;
            const auto* end = ends[match[1].str() == "source" ? 0 : 1];
            const Value* state = nullptr;
            for (const auto& candidate : itemsOf(get(end, "states"))) {
                if (isText(get(&candidate, "symbol"), match[2].str())) { state = &candidate; break; }
            }
            if (!state) {
                const auto* endName = get(end, "name");
                invalidArray(record, (endName ? templateText(endName) : templateText(match[1].str() == "source" ? member.source : member.target)) + " has no state " + match[2].str());
            }
            const auto* id = get(state, "id");
            return id ? *id : Value();
        }
        if (key == "id" || endsWith(key, "Id")) {
            std::smatch match;
            if (std::regex_match(value.text, match, memberToken)) return number(member.id + numberOfText(match[1].str()));
        }
        return value;
    };
    const std::function<Value(const Value&, const std::string&)> copy = [&](const Value& value, const std::string& key) -> Value {
        if (value.isArray()) {
            auto out = Value::array();
            out.items.reserve(value.items.size());
            for (const auto& item : value.items) out.items.push_back(copy(item, key));
            return out;
        }
        if (value.isObject()) {
            auto out = Value::object();
            out.members.reserve(value.members.size());
            for (const auto& [name, item] : value.members) out.members.emplace_back(name, copy(item, name));
            return out;
        }
        return resolve(value, key);
    };
    const auto* definition = get(&record, "definition");
    auto body = definition ? copy(*definition, "") : Value();
    const auto* columns = get(get(&record, "perMember"), "parameters");
    if (jsonText::truthy(columns) && isArray(get(&body, "parameters"))) {
        for (auto& parameter : body.member("parameters")->items) {
            const auto symbol = templateText(get(&parameter, "symbol"));
            const auto* column = get(columns, symbol);
            if (!column) continue;
            Value copied = parameter.isObject() ? parameter : Value::object();
            const auto at = static_cast<std::size_t>(member.index);
            if (column->isArray() && at < column->items.size()) copied.set("value", column->items[at]);
            else copied.erase("value");
            parameter = std::move(copied);
        }
    }
    auto edge = Value::object();
    edge.set("id", number(member.id));
    if (body.isObject() && body.has("groupId")) edge.set("groupId", *body.member("groupId"));
    edge.set("name", arrayMemberName(record, member));
    if (body.isObject()) for (auto& [name, value] : body.members) edge.set(name, std::move(value));
    return edge;
}

Value withoutArrayId(const Value& edge) {
    Value copy = edge;
    copy.erase("arrayId");
    return copy;
}

bool isSentinel(const Value& edge) { return edge.isObject() && edge.has("sentinel"); }
bool isArraysSentinel(const Value& edge) { return isText(get(&edge, "sentinel"), arraysRequirement); }
bool isAlgebraicSentinel(const Value& edge) { return isText(get(&edge, "sentinel"), algebraicRequirement); }

// sentinelEdge (src/projectRequirements.mjs), at a node's missing state (-1) when `nodeId` is given.
Value sentinelEdge(double id, const std::string& name, const std::string& requirement, const Value* nodeId) {
    auto edge = Value::object();
    edge.set("id", number(id));
    edge.set("name", text(name));
    edge.set("sentinel", text(requirement));
    auto end = Value::object();
    if (nodeId) {
        end.set("nodeId", *nodeId);
        end.set("stateId", number(-1));
    } else {
        end.set("nodeId", number(0));
    }
    edge.set("source", end);
    edge.set("target", end);
    return edge;
}

// definitionOf: a member's relationship written as a definition, its ends as roles and its own ids as "member+k" (k below `limit`).
Value definitionOf(const Value& edge, const Value* source, const Value* target, double limit) {
    std::unordered_map<std::string, std::string> states;
    const Value* ends[2] = {source, target};
    const char* roles[2] = {"source", "target"};
    for (int role = 0; role < 2; ++role) {
        for (const auto& state : itemsOf(get(ends[role], "states"))) states[keyOf(get(&state, "id"))] = std::string(roles[role]) + "." + templateText(get(&state, "symbol"));
    }
    const double edgeId = numberOf(get(&edge, "id"));
    static const std::set<std::string> outsideReferences{"sharedParameterId", "groupId", "subsystemId", "definitionId"};
    const auto token = [&](const Value& value, const std::string& key) -> Value {
        if (key == "nodeId" && value.isNumber()) {
            if (same(&value, get(source, "id"))) return text("source");
            if (same(&value, get(target, "id"))) return text("target");
            return value;
        }
        if (key == "stateId" && value.isNumber()) {
            const auto found = states.find(keyOf(&value));
            return found == states.end() ? value : text(found->second);
        }
        if ((key == "id" || endsWith(key, "Id")) && !outsideReferences.contains(key) && isSafeInteger(&value)) {
            const double offset = value.number - edgeId;
            if (offset > 0 && offset < limit) return text("member+" + jsonText::numberText(offset));
        }
        return value;
    };
    const std::function<Value(const Value&, const std::string&)> copy = [&](const Value& value, const std::string& key) -> Value {
        if (value.isArray()) {
            auto out = Value::array();
            for (const auto& item : value.items) out.items.push_back(copy(item, key));
            return out;
        }
        if (value.isObject()) {
            auto out = Value::object();
            for (const auto& [name, item] : value.members) out.members.emplace_back(name, copy(item, name));
            return out;
        }
        return token(value, key);
    };
    auto rest = Value::object();
    for (const auto& [name, item] : edge.members) if (name != "id" && name != "arrayId") rest.members.emplace_back(name, item);
    return copy(rest, "");
}

// sharedPart: a definition without its name and its parameters' values, which may be columns.
std::string sharedPart(const Value& definition) {
    Value rest = definition;
    rest.erase("name");
    if (auto* parameters = mutableItems(rest.member("parameters"))) for (auto& parameter : *parameters) parameter.erase("value");
    return canonicalJson(&rest);
}

double roomBetween(const Value& ids) {
    std::vector<double> sorted;
    for (const auto& id : ids.items) sorted.push_back(numberOf(&id));
    std::sort(sorted.begin(), sorted.end());
    double room = std::numeric_limits<double>::infinity();
    for (std::size_t index = 1; index < sorted.size(); ++index) room = std::min(room, sorted[index] - sorted[index - 1]);
    return std::isfinite(room) ? room : 1;
}

struct Derived {
    Value record;
    std::vector<double> memberIndexes;
};

// deriveArray: the array the relationships `present` (member index → relationship, without arrayId) make over the slots of `shape`.
std::optional<Derived> deriveArray(const Value& shape, const std::map<double, Value>& present, const NodesById& byId, const Value* previous) {
    const auto members = arrayMembers(shape);
    const auto* memberIds = get(&shape, "memberIds");
    const double limit = isArray(get(memberIds, "list")) ? roomBetween(*get(memberIds, "list")) : numberOf(get(memberIds, "step"));
    struct Candidate {
        const Member* member;
        const Value* edge;
        Value definition;
        std::string key;
    };
    std::vector<Candidate> candidates;
    for (const auto& member : members) {
        const auto found = present.find(member.index);
        if (found == present.end()) continue;
        const auto& edge = found->second;
        const auto* source = nodeWithId(byId, member.source);
        const auto* target = nodeWithId(byId, member.target);
        if (!same(get(get(&edge, "source"), "nodeId"), member.source) || !same(get(get(&edge, "target"), "nodeId"), member.target)) continue;
        auto definition = definitionOf(edge, source, target, limit);
        auto key = sharedPart(definition);
        candidates.push_back({&member, &edge, std::move(definition), std::move(key)});
    }
    // Each shared part's count, in the order each first comes (the JS Map's), found by hash: an array whose members all differ has as many.
    std::vector<std::pair<std::string, std::size_t>> counts;
    std::unordered_map<std::string_view, std::size_t> countAt;
    for (const auto& candidate : candidates) {
        const auto [entry, added] = countAt.try_emplace(candidate.key, counts.size());
        if (added) counts.emplace_back(candidate.key, 1);
        else ++counts[entry->second].second;
    }
    const std::optional<std::string> previousKey = previous ? std::optional<std::string>(sharedPart(*previous)) : std::nullopt;
    const std::pair<std::string, std::size_t>* chosen = nullptr;
    for (const auto& entry : counts) {
        if (!chosen || entry.second > chosen->second || (entry.second == chosen->second && previousKey && entry.first == *previousKey)) chosen = &entry;
    }
    std::vector<const Candidate*> picked;
    if (chosen) for (const auto& candidate : candidates) if (candidate.key == chosen->first) picked.push_back(&candidate);
    if (picked.empty()) return std::nullopt;
    const double count = memberCount(get(&shape, "members"));
    const auto size = static_cast<std::size_t>(count);
    Value definition = picked.front()->definition;
    auto perMember = Value::object();
    const auto shapeName = templateText(get(&shape, "name"));
    bool numbered = !isText(get(get(&shape, "members"), "pattern"), "pairs");
    for (const auto* candidate : picked) {
        const auto* name = get(candidate->edge, "name");
        if (!isText(name, shapeName + " " + jsonText::numberText(candidate->member->sourcePlace) + "\u2013" + jsonText::numberText(candidate->member->targetPlace))) {
            numbered = false;
            break;
        }
    }
    const auto* firstName = get(picked.front()->edge, "name");
    bool namesDiffer = false;
    for (const auto* candidate : picked) {
        const auto* name = get(candidate->edge, "name");
        if (!(name == firstName || same(name, firstName))) { namesDiffer = true; break; }
    }
    if (numbered || namesDiffer) {
        definition.erase("name");
        if (!numbered) {
            auto names = Value::array();
            names.items.assign(size, Value());
            for (const auto* candidate : picked) {
                const auto* name = get(candidate->edge, "name");
                names.items[static_cast<std::size_t>(candidate->member->index)] = name ? *name : Value();
            }
            perMember.set("names", std::move(names));
        }
    }
    if (auto* parameters = mutableItems(definition.member("parameters"))) {
        for (std::size_t position = 0; position < parameters->size(); ++position) {
            auto& parameter = (*parameters)[position];
            const auto valueAt = [&](const Candidate* candidate) -> const Value* {
                const auto& own = itemsOf(get(candidate->edge, "parameters"));
                return position < own.size() ? get(&own[position], "value") : nullptr;
            };
            const auto first = canonicalJson(valueAt(picked.front()));
            bool alike = true;
            for (const auto* candidate : picked) if (canonicalJson(valueAt(candidate)) != first) { alike = false; break; }
            if (alike) continue;
            parameter.erase("value");
            if (!perMember.has("parameters")) perMember.set("parameters", Value::object());
            auto column = Value::array();
            column.items.assign(size, Value());
            for (const auto* candidate : picked) {
                const auto* value = valueAt(candidate);
                column.items[static_cast<std::size_t>(candidate->member->index)] = value ? *value : Value();
            }
            perMember.member("parameters")->set(templateText(get(&parameter, "symbol")), std::move(column));
        }
    }
    std::set<double> indexes;
    for (const auto* candidate : picked) indexes.insert(candidate->member->index);
    auto detached = Value::array();
    for (const auto& member : members) if (!indexes.contains(member.index)) detached.items.push_back(number(member.id));
    Derived derived;
    derived.record = Value::object();
    if (const auto* id = get(&shape, "id")) derived.record.set("id", *id);
    if (const auto* name = get(&shape, "name")) derived.record.set("name", *name);
    if (const auto* shapeMembers = get(&shape, "members")) derived.record.set("members", *shapeMembers);
    if (memberIds) derived.record.set("memberIds", *memberIds);
    derived.record.set("definition", previous && canonicalJson(previous) == canonicalJson(&definition) ? *previous : definition);
    if (!perMember.members.empty()) derived.record.set("perMember", std::move(perMember));
    if (!detached.items.empty()) derived.record.set("detached", std::move(detached));
    for (const auto* candidate : picked) derived.memberIndexes.push_back(candidate->member->index);
    return derived;
}

struct Packed {
    Value record;
    std::vector<double> memberIds;
};

// packOne: one array packed from the relationships that are its members (member id → relationship), or nothing when none is left.
std::optional<Packed> packOne(const Value& record, const std::map<std::string, const Value*>& present, const NodesById& byId) {
    Value shape = record;
    auto* members = shape.member("members");
    const auto inModel = [&](Value& id) {
        if (nullish(&id) || !nodeWithId(byId, &id)) id = Value();
    };
    if (isText(get(members, "pattern"), "pairs")) {
        if (auto* pairs = mutableItems(get(members, "pairs"))) for (auto& pair : *pairs) if (auto* ends = mutableItems(&pair)) for (auto& id : *ends) inModel(id);
    } else if (auto* list = mutableItems(get(get(members, "nodes"), "list"))) {
        for (auto& id : *list) inModel(id);
    }
    const auto slots = arrayMembers(shape);
    std::map<double, const Value*> presentByIndex;
    for (const auto& member : slots) {
        const auto found = present.find("n" + jsonText::numberText(member.id));
        if (found != present.end()) presentByIndex[member.index] = found->second;
    }
    if (presentByIndex.empty()) return std::nullopt;
    std::unordered_set<std::string> detached;
    for (const auto& id : itemsOf(get(&record, "detached"))) detached.insert(keyOf(&id));
    bool unchanged = canonicalJson(get(&shape, "members")) == canonicalJson(get(&record, "members"));
    if (unchanged) {
        for (const auto& member : slots) {
            const auto found = presentByIndex.find(member.index);
            const auto memberKey = "n" + jsonText::numberText(member.id);
            if (found == presentByIndex.end()) {
                if (!detached.contains(memberKey)) { unchanged = false; break; }
                continue;
            }
            if (detached.contains(memberKey)) { unchanged = false; break; }
            const auto expanded = expandMember(record, member, byId);
            const auto given = withoutArrayId(*found->second);
            if (canonicalJson(&expanded) != canonicalJson(&given)) { unchanged = false; break; }
        }
    }
    if (unchanged) {
        for (const auto& id : itemsOf(get(&record, "detached"))) {
            if (std::none_of(slots.begin(), slots.end(), [&](const Member& member) { return id.isNumber() && member.id == id.number; })) { unchanged = false; break; }
        }
    }
    if (unchanged) {
        Packed packed{record, {}};
        for (const auto& [index, edge] : presentByIndex) packed.memberIds.push_back(numberOf(get(edge, "id")));
        return packed;
    }
    std::map<double, Value> withoutIds;
    for (const auto& [index, edge] : presentByIndex) withoutIds.emplace(index, withoutArrayId(*edge));
    auto derived = deriveArray(shape, withoutIds, byId, get(&record, "definition"));
    if (!derived) return std::nullopt;
    // Fields of the entry this version does not know are kept, in the entry's order, then the derived entry's new ones.
    static const std::set<std::string> derivedKeys{"id", "name", "members", "memberIds", "definition", "perMember", "detached"};
    auto result = Value::object();
    for (const auto& [key, value] : record.members) if (!derivedKeys.contains(key)) result.set(key, value);
    for (const auto& [key, value] : derived->record.members) result.set(key, value);
    auto ordered = Value::object();
    for (const auto& [key, value] : record.members) if (ownKey(key) && result.has(key)) ordered.set(key, *result.member(key));
    for (const auto& [key, value] : result.members) if (ownKey(key) && !ordered.has(key)) ordered.set(key, value);
    Packed packed{std::move(ordered), {}};
    for (const auto index : derived->memberIndexes) packed.memberIds.push_back(numberOf(get(presentByIndex.at(index), "id")));
    return packed;
}

// The arrays' sentinels (sentinelsFor, src/relationshipArrays.mjs), for a document whose subsystems are taken out already: one, at the
// first node an array names (or the first node), its id one more than any the document uses.
Value arraysSentinel(const Value& document, const std::vector<const Value*>& records, const Value& edges) {
    double largest = 0;
    const auto visit = [&](const Value& value, const std::string& key) {
        if (key == "id" && isSafeInteger(&value)) largest = std::max(largest, value.number);
    };
    for (const auto& [key, value] : document.members) {
        if (key == "edges") walkLeaves(edges, visit, key);
        else walkLeaves(value, visit, key);
    }
    if (!document.has("edges")) walkLeaves(edges, visit, "edges");
    for (const auto* record : records) largest = jsMax(largest, largestArrayId(*record));
    const auto& nodes = itemsOf(get(&document, "nodes"));
    if (nodes.empty() || nullish(get(&nodes.front(), "id"))) return sentinelEdge(largest + 1, arraysSentinelName, arraysRequirement, nullptr);
    std::unordered_set<std::string> named;
    for (const auto* record : records) {
        const auto* members = get(record, "members");
        if (isText(get(members, "pattern"), "pairs")) {
            for (const auto& pair : itemsOf(get(members, "pairs"))) for (const auto& id : itemsOf(&pair)) if (!nullish(&id)) named.insert(keyOf(&id));
        } else {
            for (const auto& id : itemsOf(get(get(members, "nodes"), "list"))) if (!nullish(&id)) named.insert(keyOf(&id));
        }
    }
    const Value* first = &nodes.front();
    for (const auto& node : nodes) if (named.contains(keyOf(get(&node, "id")))) { first = &node; break; }
    return sentinelEdge(largest + 1, arraysSentinelName, arraysRequirement, get(first, "id"));
}

// ---- 1. An array's own live parameter linked (withArrayParametersLinked, live alone) -------------------------------------------------

std::vector<const Value*> ownArrayParameters(const Value& record) {
    std::vector<const Value*> own;
    const auto* columns = get(get(&record, "perMember"), "parameters");
    for (const auto& parameter : itemsOf(get(get(&record, "definition"), "parameters"))) {
        if (get(&parameter, "sharedParameterId")) continue;
        if (get(columns, templateText(get(&parameter, "symbol")))) continue;
        own.push_back(&parameter);
    }
    return own;
}

// withHeldRecords: the document with `records` as its arrays, right after its relationships, every other key where it was.
void withHeldRecords(Value& document, Value records) {
    auto result = Value::object();
    const bool any = !records.items.empty();
    for (auto& [key, value] : document.members) {
        if (key == "relationshipArrays" || !ownKey(key)) continue;
        result.members.emplace_back(key, std::move(value));
        if (key == "edges" && any) result.members.emplace_back("relationshipArrays", std::move(records));
    }
    document = std::move(result);
}

bool linkArrayLiveParameters(Value& document) {
    const auto& records = itemsOf(document.member("relationshipArrays"));
    bool anyOwn = false;
    for (const auto& record : records) if (!ownArrayParameters(record).empty()) { anyOwn = true; break; }
    if (!anyOwn) return false;
    // arrayParameterIds: numbered after every id the document uses, an array's members' ids included.
    double next = 0;
    for (const auto& [key, value] : document.members) if (key != "relationshipArrays") collectEntityIds(value, [&](double id) { next = jsMax(next, id); });
    for (const auto& record : records) next = jsMax(next, largestArrayId(record));
    next += 1;
    std::unordered_map<std::string, double> ids;
    for (const auto& record : records) {
        for (const auto* parameter : ownArrayParameters(record)) ids[templateText(get(&record, "id")) + ":" + templateText(get(parameter, "symbol"))] = next++;
    }
    struct Variable {
        double parameterId;
        const Value* arrayId;
        std::string arrayName;
        std::string symbol;
        std::string name;
        const Value* value;
        Value unit;
        const Value* control;
    };
    std::vector<Variable> variables;
    for (const auto& record : records) {
        for (const auto* parameter : ownArrayParameters(record)) {
            if (!isText(get(parameter, "mode"), "live")) continue;
            const auto* unit = get(parameter, "unit");
            variables.push_back({ids.at(templateText(get(&record, "id")) + ":" + templateText(get(parameter, "symbol"))), get(&record, "id"),
                templateText(get(&record, "name")), templateText(get(parameter, "symbol")), templateText(orElse(get(parameter, "name"), get(parameter, "symbol"))),
                get(parameter, "value"), nullish(unit) ? text("") : *unit, jsonText::truthy(get(parameter, "control")) ? get(parameter, "control") : nullptr});
        }
    }
    if (variables.empty()) return false;
    std::unordered_set<std::string> taken;
    for (const auto& shared : itemsOf(document.member("sharedParameters"))) if (const auto* symbol = get(&shared, "symbol"); symbol && symbol->isString()) taken.insert(symbol->text);
    std::vector<Value> added;
    std::unordered_map<std::string, double> linked;
    for (const auto& variable : variables) {
        auto symbol = variable.symbol + "Array";
        for (int suffix = 2; taken.contains(symbol); ++suffix) symbol = variable.symbol + "Array" + std::to_string(suffix);
        taken.insert(symbol);
        auto shared = Value::object();
        shared.set("id", number(variable.parameterId));
        shared.set("name", text(variable.arrayName + " \u00b7 " + variable.name));
        shared.set("symbol", text(symbol));
        if (variable.value) shared.set("value", *variable.value);
        shared.set("unit", variable.unit);
        shared.set("mode", text("live"));
        if (variable.control) shared.set("control", *variable.control);
        added.push_back(std::move(shared));
        linked[templateText(variable.arrayId) + ":" + variable.symbol] = variable.parameterId;
    }
    auto changedRecords = Value::array();
    for (const auto& record : records) {
        Value next = record;
        const bool mine = std::any_of(variables.begin(), variables.end(), [&](const Variable& variable) { return same(variable.arrayId, get(&record, "id")); });
        if (mine) {
            if (auto* parameters = mutableItems(get(next.member("definition"), "parameters"))) {
                for (auto& parameter : *parameters) {
                    const auto found = linked.find(templateText(get(&record, "id")) + ":" + templateText(get(&parameter, "symbol")));
                    if (found == linked.end()) continue;
                    parameter.set("sharedParameterId", number(found->second));
                    parameter.set("mode", text("constant"));
                    parameter.erase("tuning");
                    parameter.erase("control");
                }
            }
        }
        changedRecords.items.push_back(std::move(next));
    }
    auto shared = Value::array();
    shared.items = itemsOf(document.member("sharedParameters"));
    for (auto& entry : added) shared.items.push_back(std::move(entry));
    withHeldRecords(document, std::move(changedRecords));
    document.set("sharedParameters", std::move(shared));
    return true;
}

// ---- Terms reaching states (termsReachingStates, stateKinds: src/ratesAndUpdates.mjs) ----------------------------------------------

struct Reach {
    bool reached = false;
    bool setsValue = false;
};
using ReachMap = std::unordered_map<std::string, Reach>;

bool enabledItem(const Value* item) { return !(item && isObject(item) && get(item, "enabled") && get(item, "enabled")->kind == Kind::boolean && !get(item, "enabled")->boolean) && !jsonText::truthy(get(item, "deleted")); }
bool presentItem(const Value* item) { return !jsonText::truthy(get(item, "deleted")); }

// sourceTermStateId.
const Value* sourceTermStateId(const Value& node, const Value& term) {
    const auto* implementation = get(&term, "implementation");
    const auto* kind = get(implementation, "kind");
    const bool programmable = jsonText::truthy(implementation) && (isText(kind, "cpp") || isText(kind, "python") || isText(kind, "plugin"));
    const auto* stateId = programmable ? get(get(implementation, "output"), "stateId") : get(get(get(&term, "expressionModel"), "output"), "stateId");
    if (!nullish(stateId)) return stateId;
    if (programmable) return nullptr;
    for (const auto& state : itemsOf(get(&node, "states"))) if (same(get(&state, "symbol"), get(&term, "state"))) return get(&state, "id");
    return nullptr;
}

// relationshipResetsOnly (src/resets.mjs) and relationshipHoldsOnly (src/conditions.mjs).
bool withoutOwnEquation(const Value& edge) {
    const auto* implementation = get(&edge, "implementation");
    if (jsonText::truthy(implementation) && !isText(get(implementation, "kind"), "equation")) return false;
    if (isArray(get(get(&edge, "equationModel"), "outputs"))) return false;
    return jsonText::trim(textOrEmpty(get(get(&edge, "equationModel"), "latex"))).empty() && jsonText::trim(textOrEmpty(get(&edge, "equation"))).empty();
}
bool relationshipResetsOnly(const Value& edge) { return !itemsOf(get(&edge, "resets")).empty() && withoutOwnEquation(edge); }
bool hasConditions(const Value* owner) { return !itemsOf(get(owner, "conditions")).empty(); }
bool relationshipHoldsOnly(const Value& edge) { return hasConditions(&edge) && withoutOwnEquation(edge); }

ReachMap termsReachingStates(const std::vector<Value>& nodes, const std::vector<Value>& edges, bool includeDisabled) {
    const auto counts = [&](const Value* item) { return includeDisabled ? presentItem(item) : enabledItem(item); };
    ReachMap reaching;
    const auto add = [&](const Value* stateId, bool setsValue) {
        if (nullish(stateId) || isText(stateId, "")) return;
        auto& entry = reaching[numberKey(stateId)];
        entry.reached = true;
        entry.setsValue = entry.setsValue || setsValue;
    };
    NodesById byId;
    for (const auto& node : nodes) byId[keyOf(get(&node, "id"))] = &node;
    const auto firstStateId = [&](const Value* nodeId) -> const Value* {
        const auto& states = itemsOf(get(nodeWithId(byId, nodeId), "states"));
        return states.empty() ? nullptr : get(&states.front(), "id");
    };
    for (const auto& node : nodes) {
        if (!counts(&node)) continue;
        for (const auto& term : itemsOf(get(&node, "sourceTerms"))) add(sourceTermStateId(node, term), get(&term, "setsValue") && get(&term, "setsValue")->kind == Kind::boolean && get(&term, "setsValue")->boolean);
        const auto* implementation = get(&node, "implementation");
        const bool fmi = isText(get(implementation, "kind"), "fmi");
        const bool exchange = fmi && isText(get(implementation, "interface"), "modelExchange");
        for (const auto& output : itemsOf(get(implementation, "outputs"))) {
            const auto* says = get(&output, "setsValue");
            add(get(&output, "stateId"), !exchange && ((says && says->kind == Kind::boolean && says->boolean) || fmi));
        }
        if (exchange) {
            std::unordered_set<std::string> outputStates;
            for (const auto& output : itemsOf(get(implementation, "outputs"))) outputStates.insert(keyOf(get(&output, "stateId")));
            for (const auto& entry : itemsOf(get(implementation, "states"))) if (!outputStates.contains(keyOf(get(&entry, "stateId")))) add(get(&entry, "stateId"), false);
        }
    }
    static const Value empty = Value::object();
    for (const auto& edge : edges) {
        if (!counts(&edge)) continue;
        struct End {
            const Value* nodeId;
            const Value* stateId;
        };
        const auto endpoint = [&](const char* role) -> End {
            const auto* value = get(&edge, role);
            if (value && (value->isObject() || value->isArray())) {
                const auto* stateId = get(value, "stateId");
                return {get(value, "nodeId"), jsonText::truthy(stateId) ? stateId : nullptr};
            }
            const auto* stateId = get(&edge, std::string(role) + "StateId");
            return {value, jsonText::truthy(stateId) ? stateId : nullptr};
        };
        const auto source = endpoint("source");
        const auto target = endpoint("target");
        const auto* sourceNode = nodeWithId(byId, source.nodeId);
        const auto* targetNode = nodeWithId(byId, target.nodeId);
        if (!counts(sourceNode ? sourceNode : &empty) || !counts(targetNode ? targetNode : &empty)) continue;
        const auto nodeIdOf = [&](bool sourceRole) { return sourceRole ? source.nodeId : target.nodeId; };
        if (relationshipResetsOnly(edge) || relationshipHoldsOnly(edge)) continue;
        if (const auto* outputs = get(get(&edge, "equationModel"), "outputs"); isArray(outputs)) {
            for (const auto& output : outputs->items) add(get(&output, "stateId"), true);
            continue;
        }
        if (const auto* programOutputs = get(get(&edge, "implementation"), "outputs"); isArray(programOutputs) && !programOutputs->items.empty()) {
            for (const auto& output : programOutputs->items) add(get(&output, "stateId"), false);
            continue;
        }
        // edge.implementation?.output ?? edge.equationModel?.output ?? { role: 'target', stateId: target.stateId }
        const Value* output = orElse(get(get(&edge, "implementation"), "output"), get(get(&edge, "equationModel"), "output"));
        const bool fallback = nullish(output);
        const bool sourceRole = !fallback && isText(get(output, "role"), "source");
        const Value* outputStateId = fallback ? target.stateId : get(output, "stateId");
        const Value* stateId = jsonText::truthy(outputStateId) ? outputStateId : nullptr;
        if (!stateId) stateId = sourceRole ? source.stateId : target.stateId;
        if (!jsonText::truthy(stateId)) stateId = firstStateId(nodeIdOf(sourceRole));
        add(stateId, false);
        if (isText(get(&edge, "directionality"), "bidirectional")) {
            const Value* other = sourceRole ? target.stateId : source.stateId;
            if (!jsonText::truthy(other)) other = firstStateId(nodeIdOf(!sourceRole));
            add(other, false);
        }
    }
    return reaching;
}

// stateKinds: each state's kind, by Number(id): as it says it, else Update when something sets its value.
std::unordered_map<std::string, std::string> stateKinds(const std::vector<Value>& nodes, const std::vector<Value>& edges) {
    const auto reaching = termsReachingStates(nodes, edges, true);
    std::unordered_map<std::string, std::string> kinds;
    for (const auto& node : nodes) {
        for (const auto& state : itemsOf(get(&node, "states"))) {
            const auto key = numberKey(get(&state, "id"));
            if (const auto* kind = get(&state, "kind")) {
                kinds[key] = isText(kind, "update") || isText(kind, "algebraic") || isText(kind, "found") ? kind->text : "rate";
                continue;
            }
            const auto found = reaching.find(key);
            kinds[key] = found != reaching.end() && found->second.setsValue ? "update" : "rate";
        }
    }
    return kinds;
}

// ---- 2. In ports' test signals (applyRootPortSignals, src/components.mjs) -----------------------------------------------------------

// constantSignalNumber: a finite number, or text that is one; nothing for anything else.
std::optional<double> constantSignalNumber(const Value* value) {
    if (value && value->isNumber()) return std::isfinite(value->number) ? std::optional<double>(value->number) : std::nullopt;
    if (!value || !value->isString() || jsonText::trim(value->text).empty()) return std::nullopt;
    const double given = numberOfText(value->text);
    return std::isfinite(given) ? std::optional<double>(given) : std::nullopt;
}

// scheduleProblem (src/parameterSchedule.mjs): whether a schedule cannot be kept.
bool scheduleProblem(const Value* schedule) {
    if (!isText(get(schedule, "interpolation"), "linear") && !isText(get(schedule, "interpolation"), "hold")) return true;
    const auto& samples = itemsOf(get(schedule, "samples"));
    if (samples.empty()) return true;
    for (std::size_t index = 0; index < samples.size(); ++index) {
        const auto& sample = samples[index];
        if (!sample.isArray() || sample.items.size() != 2 || !isFiniteNumber(&sample.items[0]) || !isFiniteNumber(&sample.items[1])) return true;
        if (index && !(sample.items[0].number > samples[index - 1].items[0].number)) return true;
    }
    return false;
}

struct RootPort {
    const Value* nodeId;
    const Value* stateId;
    std::string name;
    const Value* signal;
};

// rootPorts, filtered to those whose signal is used when the project runs on its own (rootPortSignalUsable).
std::vector<RootPort> signalledRootPorts(const Value& document) {
    const auto& ports = itemsOf(get(get(&document, "component"), "ports"));
    if (ports.empty()) return {};
    struct Owner {
        const Value* node;
        const Value* state;
    };
    std::unordered_map<std::string, Owner> owners;
    const auto& nodes = itemsOf(get(&document, "nodes"));
    const auto& edges = itemsOf(get(&document, "edges"));
    for (const auto& node : nodes) for (const auto& state : itemsOf(get(&node, "states"))) owners[keyOf(get(&state, "id"))] = {&node, &state};
    const auto reaching = termsReachingStates(nodes, edges, false);
    const auto kinds = stateKinds(nodes, edges);
    std::vector<RootPort> signalled;
    for (const auto& port : ports) {
        const auto owner = owners.find(keyOf(get(&port, "stateId")));
        if (owner == owners.end()) continue;
        const auto* node = owner->second.node;
        const auto* state = owner->second.state;
        const auto* signal = get(&port, "signal");
        if (!jsonText::truthy(signal)) continue;
        // rootPortSignalUnused: a signal that is no signal, an out port, a Rate, or a state something in the model reaches.
        const auto* kind = get(signal, "kind");
        const bool problem = isText(kind, "constant") ? !constantSignalNumber(get(signal, "value")) : isText(kind, "schedule") ? scheduleProblem(signal) : true;
        if (problem) continue;
        if (isText(orElse(get(&port, "direction"), nullptr), "out")) continue;
        const auto stateKey = numberKey(get(state, "id"));
        const auto foundKind = kinds.find(stateKey);
        if (foundKind == kinds.end() || foundKind->second != "update") continue;
        const auto reached = reaching.find(stateKey);
        if (reached != reaching.end() && reached->second.reached) continue;
        const auto* portName = get(&port, "name");
        const auto name = jsonText::truthy(portName) ? templateText(portName)
            : templateText(orElse(get(node, "name"), get(node, "title"))) + " \u00b7 " + templateText(orElse(get(state, "name"), orElse(get(state, "label"), get(state, "symbol"))));
        signalled.push_back({get(node, "id"), get(state, "id"), name, signal});
    }
    return signalled;
}

// Whether step 1 or 2 would number new parts after every id the document uses (collectEntityIds), its subsystem definitions' included: the
// only steps that read the definitions, which step 3 then takes out. The conditions under which each of them goes on to count.
bool readsEveryId(const Value& document) {
    for (const auto& record : itemsOf(document.member("relationshipArrays"))) if (!ownArrayParameters(record).empty()) return true;
    return !signalledRootPorts(document).empty() || includesText(document.member("requires"), rootPortSignalsRequirement);
}

bool applyRootPortSignals(Value& document) {
    const auto signalled = signalledRootPorts(document);
    const bool hasRequirement = includesText(document.member("requires"), rootPortSignalsRequirement);
    if (signalled.empty() && !hasRequirement) return false;
    // The ports' values copied before the document changes under them.
    struct Applied {
        Value nodeId;
        Value stateId;
        std::string name;
        Value signal;
    };
    std::vector<Applied> applied;
    for (const auto& port : signalled) applied.push_back({port.nodeId ? *port.nodeId : Value(), port.stateId ? *port.stateId : Value(), port.name, *port.signal});
    // idAllocator: one more than every id the document uses, an array's members' included.
    double next = 0;
    collectEntityIds(document, [&](double id) { next = jsMax(next, id); });
    for (const auto& record : itemsOf(document.member("relationshipArrays"))) next = jsMax(next, largestArrayId(record));
    next += 1;
    std::unordered_set<std::string> taken;
    const auto take = [&](const Value* symbol) { if (symbol && symbol->isString() && !symbol->text.empty()) taken.insert(symbol->text); };
    for (const auto& shared : itemsOf(document.member("sharedParameters"))) take(get(&shared, "symbol"));
    for (const auto& node : itemsOf(document.member("nodes"))) {
        for (const auto& state : itemsOf(get(&node, "states"))) take(get(&state, "symbol"));
        for (const auto& term : itemsOf(get(&node, "sourceTerms"))) for (const auto& parameter : itemsOf(get(&term, "parameters"))) take(get(&parameter, "symbol"));
        for (const auto& condition : itemsOf(get(&node, "conditions"))) for (const auto& parameter : itemsOf(get(&condition, "parameters"))) take(get(&parameter, "symbol"));
    }
    for (const auto& edge : itemsOf(document.member("edges"))) for (const auto& parameter : itemsOf(get(&edge, "parameters"))) take(get(&parameter, "symbol"));
    for (const auto& port : applied) {
        Value* node = nullptr;
        for (auto& candidate : *mutableItems(document.member("nodes"))) if (same(get(&candidate, "id"), &port.nodeId)) { node = &candidate; break; }
        const Value* state = nullptr;
        for (const auto& candidate : itemsOf(get(node, "states"))) if (same(get(&candidate, "id"), &port.stateId)) { state = &candidate; break; }
        const std::optional<Value> symbolValue = get(state, "symbol") ? std::optional<Value>(*get(state, "symbol")) : std::nullopt;
        const auto* unitValue = get(state, "unit");
        const Value unit = nullish(unitValue) ? text("") : *unitValue;
        auto terms = Value::array();
        const double termId = next++;
        auto output = Value::object();
        if (const auto* stateId = get(state, "id")) output.set("stateId", *stateId);
        if (isText(get(&port.signal, "kind"), "constant")) {
            const double value = *constantSignalNumber(get(&port.signal, "value"));
            const auto literal = jsonText::numberText(value);
            auto term = Value::object();
            term.set("id", number(termId));
            if (symbolValue) term.set("state", *symbolValue);
            term.set("expression", text(literal));
            term.set("setsValue", Value::ofBoolean(true));
            auto model = Value::object();
            model.set("latex", text(literal));
            model.set("output", output);
            model.set("bindings", Value::array());
            model.set("mathJson", number(value));
            term.set("expressionModel", std::move(model));
            term.set("parameters", Value::array());
            terms.items = itemsOf(get(node, "sourceTerms"));
            terms.items.push_back(std::move(term));
            node->set("sourceTerms", std::move(terms));
            continue;
        }
        const auto stateSymbol = templateText(symbolValue ? &*symbolValue : nullptr);
        auto symbol = stateSymbol + "Signal";
        for (int suffix = 2; taken.contains(symbol); ++suffix) symbol = stateSymbol + "Signal" + std::to_string(suffix);
        taken.insert(symbol);
        const double sharedId = next++;
        const double parameterId = next++;
        const auto& samples = get(&port.signal, "samples")->items;
        const Value firstValue = samples.front().items[1];
        auto shared = Value::object();
        shared.set("id", number(sharedId));
        shared.set("name", text(port.name + " signal"));
        shared.set("symbol", text(symbol));
        shared.set("value", firstValue);
        shared.set("unit", unit);
        shared.set("mode", text("constant"));
        auto schedule = Value::object();
        schedule.set("interpolation", *get(&port.signal, "interpolation"));
        schedule.set("samples", *get(&port.signal, "samples"));
        shared.set("schedule", std::move(schedule));
        auto sharedList = Value::array();
        sharedList.items = itemsOf(document.member("sharedParameters"));
        sharedList.items.push_back(std::move(shared));
        document.set("sharedParameters", std::move(sharedList));
        // The node found again: setting the document's shared parameters may have moved nothing, but the node is looked up afresh anyway.
        node = nullptr;
        for (auto& candidate : *mutableItems(document.member("nodes"))) if (same(get(&candidate, "id"), &port.nodeId)) { node = &candidate; break; }
        auto term = Value::object();
        term.set("id", number(termId));
        if (symbolValue) term.set("state", *symbolValue);
        term.set("expression", text(symbol));
        term.set("setsValue", Value::ofBoolean(true));
        auto model = Value::object();
        model.set("latex", text("\\mathrm{" + symbol + "}"));
        model.set("output", output);
        auto binding = Value::object();
        binding.set("kind", text("parameter"));
        binding.set("parameterId", number(parameterId));
        binding.set("symbol", text(symbol));
        auto bindings = Value::array();
        bindings.items.push_back(std::move(binding));
        model.set("bindings", std::move(bindings));
        model.set("mathJson", text(symbol));
        term.set("expressionModel", std::move(model));
        auto parameter = Value::object();
        parameter.set("id", number(parameterId));
        parameter.set("name", text(port.name + " signal"));
        parameter.set("symbol", text(symbol));
        parameter.set("value", firstValue);
        parameter.set("unit", unit);
        parameter.set("mode", text("constant"));
        parameter.set("sharedParameterId", number(sharedId));
        auto parameters = Value::array();
        parameters.items.push_back(std::move(parameter));
        term.set("parameters", std::move(parameters));
        terms.items = itemsOf(get(node, "sourceTerms"));
        terms.items.push_back(std::move(term));
        node->set("sourceTerms", std::move(terms));
    }
    if (hasRequirement) {
        auto& requirements = document.member("requires")->items;
        requirements.erase(std::remove_if(requirements.begin(), requirements.end(), [](const Value& entry) { return isText(&entry, rootPortSignalsRequirement); }), requirements.end());
        if (requirements.empty()) document.erase("requires");
    }
    return true;
}

// ---- 3. Components and subsystems (stripComponents, src/components.mjs; executionProjectDocument, src/subsystems.mjs) -----------------

// entitiesWithIds: every object with a numeric id, depth first, not inside a definition's `document`; their definitionKey taken off.
bool dropDefinitionKeys(Value& value) {
    bool changed = false;
    if (value.isArray()) {
        for (auto& item : value.items) changed = dropDefinitionKeys(item) || changed;
    } else if (value.isObject()) {
        if (const auto* id = value.member("id"); id && id->isNumber()) changed = value.erase("definitionKey") || changed;
        for (auto& [key, child] : value.members) {
            if (key == "document") continue;
            if (child.isArray() || child.isObject()) changed = dropDefinitionKeys(child) || changed;
        }
    }
    return changed;
}

// A Map of the records by id: the last of two with one id. Made once, not searched for every node and every level it is in.
using SubsystemsById = std::unordered_map<std::string, const Value*>;
SubsystemsById subsystemsById(const std::vector<Value>& subsystems) {
    SubsystemsById byId;
    for (const auto& subsystem : subsystems) byId[keyOf(get(&subsystem, "id"))] = &subsystem;
    return byId;
}
const Value* subsystemWithId(const SubsystemsById& subsystems, const Value* id) {
    const auto found = subsystems.find(keyOf(id));
    return found == subsystems.end() ? nullptr : found->second;
}

// subsystemsAround: the subsystems a node is in, innermost first.
std::vector<const Value*> subsystemsAround(const Value& node, const SubsystemsById& subsystems) {
    std::vector<const Value*> around;
    std::unordered_set<std::string> seen;
    for (const auto* at = subsystemWithId(subsystems, get(&node, "subsystemId")); at && !seen.contains(keyOf(get(at, "id")));
         at = subsystemWithId(subsystems, get(at, "parentSubsystemId"))) {
        seen.insert(keyOf(get(at, "id")));
        around.push_back(at);
    }
    return around;
}

std::vector<const Value*> settlingSubsystems(const Value& node, const SubsystemsById& subsystems) {
    std::vector<const Value*> found;
    for (const auto* at : subsystemsAround(node, subsystems)) {
        if (isText(get(at, "updates"), "oncePerStep")) break;
        if (isText(get(at, "updates"), "settle")) found.push_back(at);
    }
    return found;
}

bool solvesRings(const Value* item) { return isText(orElse(get(item, "settleRings"), get(get(item, "numerics"), "settleRings")), "solve"); }
bool saysUpdates(const Value* item) { return isText(get(item, "updates"), "settle") || isText(get(item, "updates"), "oncePerStep"); }
std::optional<double> statedLimit(const Value* item) {
    const auto* limit = get(item, "updatesLimit");
    return isSafeInteger(limit) && limit->number > 0 ? std::optional<double>(limit->number) : std::nullopt;
}

bool flattenSubsystems(Value& document) {
    bool changed = document.erase("subsystemDefinitions");
    changed = document.erase("component") || changed;
    for (const char* list : {"nodes", "edges", "edgeGroups", "sharedParameters"}) if (auto* value = document.member(list)) changed = dropDefinitionKeys(*value) || changed;
    if (auto* records = mutableItems(document.member("relationshipArrays"))) for (auto& record : *records) changed = record.erase("definitionKey") || changed;
    if (auto* shared = mutableItems(document.member("sharedParameters"))) {
        for (auto& entry : *shared) {
            changed = entry.erase("subsystemId") || changed;
            changed = entry.erase("exposed") || changed;
        }
    }
    if (auto* edges = mutableItems(document.member("edges"))) for (auto& edge : *edges) changed = edge.erase("subsystemId") || changed;
    const std::vector<Value> subsystems = itemsOf(document.member("subsystems"));
    const auto byId = subsystemsById(subsystems);
    auto* nodes = mutableItems(document.member("nodes"));
    // A node a subsystem settles settles its Updates, with the limit the engine would give it from the subsystems (nodeUpdates).
    if (nodes && std::any_of(subsystems.begin(), subsystems.end(), [](const Value& subsystem) { return isText(get(&subsystem, "updates"), "settle"); })) {
        for (auto& node : *nodes) {
            const auto settling = settlingSubsystems(node, byId);
            std::optional<double> limit = statedLimit(&node);
            for (const auto* subsystem : settling) if (const auto stated = statedLimit(subsystem)) limit = limit ? std::max(*limit, *stated) : *stated;
            const double value = limit ? *limit : 1000;
            const Value* updates = nullptr;
            if (saysUpdates(&node)) {
                updates = get(&node, "updates");
            } else {
                for (const auto* at : subsystemsAround(node, byId)) if (saysUpdates(at)) { updates = get(at, "updates"); break; }
            }
            if (!(updates ? isText(updates, "settle") : false) || settling.empty()) continue;
            node.set("updates", text("settle"));
            if (value != 1000 || node.has("updatesLimit")) node.set("updatesLimit", number(value));
            changed = true;
        }
    }
    // A subsystem solving its rings at once says it for every node its settling reaches.
    if (nodes && std::any_of(subsystems.begin(), subsystems.end(), [](const Value& subsystem) { return solvesRings(&subsystem); })) {
        for (auto& node : *nodes) {
            if (solvesRings(&node)) continue;
            const auto settling = settlingSubsystems(node, byId);
            if (std::none_of(settling.begin(), settling.end(), solvesRings)) continue;
            Value numerics = isObject(node.member("numerics")) ? *node.member("numerics") : Value::object();
            numerics.set("settleRings", text("solve"));
            node.set("numerics", std::move(numerics));
            changed = true;
        }
    }
    changed = document.erase("subsystems") || changed;
    if (nodes) for (auto& node : *nodes) changed = node.erase("subsystemId") || changed;
    return changed;
}

// ---- 4. Algebraic states (markAlgebraicStates, src/algebraicStates.mjs) ------------------------------------------------------------
// For a document whose subsystems, definitions and component block are taken out already (step 3), which is the only one the engine marks.

bool isInstantState(const Value& state) { return isText(get(&state, "kind"), "algebraic") || isText(get(&state, "kind"), "found"); }
bool holdsInstantStates(const Value& node) {
    const auto& states = itemsOf(get(&node, "states"));
    return std::any_of(states.begin(), states.end(), isInstantState);
}
bool startsNear(const Value& node) {
    for (const auto& state : itemsOf(get(&node, "states"))) if (jsonText::truthy(&state) && state.isObject() && state.has("initialValueFixed")) return true;
    return false;
}

// withRequires: `requirements` as given (none when empty), where a released Konjugate writes it: after `metadata`, or where it was.
void withRequires(Value& document, Value requirements) {
    if (document.has("requires")) {
        if (requirements.items.empty()) document.erase("requires");
        else document.set("requires", std::move(requirements));
        return;
    }
    if (requirements.items.empty()) return;
    if (!document.has("metadata")) {
        document.set("requires", std::move(requirements));
        return;
    }
    auto result = Value::object();
    for (auto& [key, value] : document.members) {
        result.members.emplace_back(key, std::move(value));
        if (key == "metadata") result.members.emplace_back("requires", std::move(requirements));
    }
    document = std::move(result);
}

// largestId: the largest safe integer under `id` or a key ending in "Id".
double largestId(const Value& value) {
    double largest = 0;
    const std::function<void(const Value&)> walk = [&](const Value& item) {
        if (item.isArray()) {
            for (const auto& child : item.items) walk(child);
        } else if (item.isObject()) {
            for (const auto& [key, child] : item.members) {
                if ((key == "id" || endsWith(key, "Id")) && isSafeInteger(&child) && child.number > largest) largest = child.number;
                else if (child.isArray() || child.isObject()) walk(child);
            }
        }
    };
    walk(value);
    return largest;
}

bool markAlgebraicStates(Value& document) {
    const auto& nodes = itemsOf(document.member("nodes"));
    const auto& edges = itemsOf(document.member("edges"));
    bool ownsConditions = std::any_of(nodes.begin(), nodes.end(), [](const Value& node) { return hasConditions(&node); });
    for (const auto& edge : edges) if (!edge.has("sentinel") && hasConditions(&edge)) ownsConditions = true;
    const bool instant = std::any_of(nodes.begin(), nodes.end(), holdsInstantStates);
    const bool needed = instant || ownsConditions;
    const bool hasSentinel = std::any_of(edges.begin(), edges.end(), isAlgebraicSentinel);
    const Value required = isArray(document.member("requires")) ? *document.member("requires") : Value::array();
    const bool listed = includesText(&required, algebraicRequirement);
    const bool lists = listed == needed;
    // Whether a state that is not found at every instant says its kind.
    bool otherKinds = false;
    for (const auto& node : nodes) for (const auto& state : itemsOf(get(&node, "states"))) if (!isInstantState(state) && state.isObject() && state.has("kind")) otherKinds = true;
    const bool kindsSaid = !needed || !instant || otherKinds;
    const bool nearKept = needed || std::none_of(nodes.begin(), nodes.end(), startsNear);
    if (needed == hasSentinel && lists && kindsSaid && nearKept) return false;
    if (needed) {
        if (!kindsSaid) {
            // sayKindsAround: every state its kind as the engine read it before its algebraic states were chosen, those kept algebraic.
            std::unordered_map<std::string, Value> kept;
            for (const auto& node : nodes) for (const auto& state : itemsOf(get(&node, "states"))) if (isInstantState(state)) kept[keyOf(get(&state, "id"))] = *get(&state, "kind");
            std::vector<Value> copies;
            for (const auto& node : nodes) {
                Value copy = node.isObject() ? node : Value::object();
                auto states = Value::array();
                for (const auto& state : itemsOf(get(&node, "states"))) {
                    Value stateCopy = state;
                    if (isInstantState(state)) stateCopy.erase("kind");
                    states.items.push_back(std::move(stateCopy));
                }
                copy.set("states", std::move(states));
                copies.push_back(std::move(copy));
            }
            std::vector<Value> ownEdges;
            for (const auto& edge : edges) if (!edge.has("sentinel")) ownEdges.push_back(edge);
            const auto kinds = stateKinds(copies, ownEdges);
            for (auto& node : copies) {
                bool holdsUpdate = false;
                for (auto& state : node.member("states")->items) {
                    const auto found = kinds.find(numberKey(get(&state, "id")));
                    const auto kind = found == kinds.end() ? std::string("rate") : found->second;
                    state.set("kind", text(kind));
                    if (kind == "update") holdsUpdate = true;
                }
                if (holdsUpdate) node.set("updates", text("settle"));
                if (auto* terms = mutableItems(node.member("sourceTerms"))) for (auto& term : *terms) term.erase("setsValue");
                for (auto& state : node.member("states")->items) {
                    const auto found = kept.find(keyOf(get(&state, "id")));
                    if (found != kept.end()) state.set("kind", found->second);
                }
            }
            auto list = Value::array();
            list.items = std::move(copies);
            document.set("nodes", std::move(list));
        }
        if (!hasSentinel) {
            // sentinelsFor: at the node of the first algebraic state or condition, else the first node.
            const double largest = largestId(document);
            const auto& nowNodes = itemsOf(document.member("nodes"));
            const Value* first = nullptr;
            for (const auto& node : nowNodes) if (holdsInstantStates(node) || hasConditions(&node)) { first = &node; break; }
            if (!first && !nowNodes.empty()) first = &nowNodes.front();
            const auto* firstId = get(first, "id");
            auto list = Value::array();
            list.items.push_back(sentinelEdge(largest + 1, algebraicSentinelName, algebraicRequirement, nullish(firstId) ? nullptr : firstId));
            if (auto* old = mutableItems(document.member("edges"))) {
                list.items.reserve(old->size() + 1);
                for (auto& edge : *old) list.items.push_back(std::move(edge));
            }
            document.set("edges", std::move(list));
        }
        if (!listed) {
            Value requirements = required;
            requirements.items.push_back(text(algebraicRequirement));
            withRequires(document, std::move(requirements));
        }
    } else {
        auto requirements = Value::array();
        for (const auto& entry : required.items) if (!isText(&entry, algebraicRequirement)) requirements.items.push_back(entry);
        withRequires(document, std::move(requirements));
        if (hasSentinel) {
            auto& list = document.member("edges")->items;
            list.erase(std::remove_if(list.begin(), list.end(), isAlgebraicSentinel), list.end());
        }
    }
    if (!nearKept) {
        if (auto* list = mutableItems(document.member("nodes"))) {
            for (auto& node : *list) {
                if (!startsNear(node)) continue;
                for (auto& state : node.member("states")->items) state.erase("initialValueFixed");
            }
        }
    }
    return true;
}

// ---- 4. Relationship arrays as a file holds them (relationshipArraysForEngine, src/relationshipArrays.mjs) ----------------------------

// withRelationshipArrays: the held document as a file holds it: the entries after its relationships, the sentinel first, the requirement
// last in `requirements` (or after `metadata`).
void withRelationshipArrays(Value& document) {
    Value records = std::move(*document.member("relationshipArrays"));
    auto unpacked = Value::object();
    for (auto& [key, value] : document.members) {
        if (key == "relationshipArrays" || !ownKey(key)) continue;
        unpacked.members.emplace_back(key, std::move(value));
        if (key == "edges") unpacked.members.emplace_back("relationshipArrays", records);
    }
    auto requirements = Value::array();
    for (const auto& entry : itemsOf(unpacked.member("requires"))) if (!isText(&entry, arraysRequirement)) requirements.items.push_back(entry);
    requirements.items.push_back(text(arraysRequirement));
    std::vector<const Value*> recordList;
    for (const auto& record : itemsOf(unpacked.member("relationshipArrays"))) recordList.push_back(&record);
    const auto* edges = unpacked.member("edges");
    std::optional<Value> sentinel;
    if (edges) sentinel = arraysSentinel(unpacked, recordList, *edges);
    const bool saysRequires = unpacked.has("requires");
    auto result = Value::object();
    for (auto& [key, value] : unpacked.members) {
        if (key == "requires") {
            result.members.emplace_back(key, requirements);
        } else if (key == "edges") {
            auto list = Value::array();
            list.items.reserve(value.items.size() + 1);
            list.items.push_back(std::move(*sentinel));
            for (auto& edge : value.items) list.items.push_back(std::move(edge));
            result.members.emplace_back(key, std::move(list));
        } else {
            result.members.emplace_back(key, std::move(value));
        }
        if (key == "metadata" && !saysRequires) result.members.emplace_back("requires", requirements);
    }
    document = std::move(result);
}

// packRelationshipArrays: an unpacked document (its arrays' members among its relationships, carrying arrayId) packed as a file holds it.
void packRelationshipArrays(Value& document) {
    std::vector<Value> records = itemsOf(document.member("relationshipArrays"));
    const auto byId = nodesById(document);
    std::map<std::string, std::map<std::string, const Value*>> membersOf;
    for (const auto& edge : itemsOf(document.member("edges"))) {
        if (nullish(get(&edge, "arrayId")) || isSentinel(edge)) continue;
        membersOf[keyOf(get(&edge, "arrayId"))][keyOf(get(&edge, "id"))] = &edge;
    }
    std::vector<Value> written;
    std::set<std::string> keptMembers;
    static const std::map<std::string, const Value*> none;
    for (const auto& record : records) {
        const auto found = membersOf.find(keyOf(get(&record, "id")));
        auto one = packOne(record, found == membersOf.end() ? none : found->second, byId);
        if (!one) continue;
        written.push_back(std::move(one->record));
        for (const auto id : one->memberIds) keptMembers.insert("n" + jsonText::numberText(id));
    }
    auto edges = Value::array();
    for (const auto& edge : itemsOf(document.member("edges"))) {
        if (isSentinel(edge) || keptMembers.contains(keyOf(get(&edge, "id")))) continue;
        edges.items.push_back(nullish(get(&edge, "arrayId")) ? edge : withoutArrayId(edge));
    }
    auto requirements = Value::array();
    for (const auto& entry : itemsOf(document.member("requires"))) if (!isText(&entry, arraysRequirement)) requirements.items.push_back(entry);
    if (!written.empty()) requirements.items.push_back(text(arraysRequirement));
    std::vector<const Value*> writtenRecords;
    for (const auto& record : written) writtenRecords.push_back(&record);
    auto result = Value::object();
    for (const auto& [key, value] : document.members) {
        if (key == "relationshipArrays") continue;
        if (key == "requires") {
            if (!requirements.items.empty()) result.set("requires", requirements);
            continue;
        }
        if (key == "edges") {
            if (!written.empty()) {
                auto list = Value::array();
                list.items.push_back(arraysSentinel(document, writtenRecords, edges));
                for (const auto& edge : edges.items) list.items.push_back(edge);
                result.set("edges", std::move(list));
                auto recordList = Value::array();
                recordList.items = written;
                result.set("relationshipArrays", std::move(recordList));
            } else {
                result.set("edges", edges);
            }
            continue;
        }
        if (ownKey(key)) result.set(key, value);
    }
    if (!requirements.items.empty() && !result.has("requires") && result.has("metadata")) {
        auto inserted = Value::object();
        for (auto& [key, value] : result.members) {
            inserted.members.emplace_back(key, std::move(value));
            if (key == "metadata") inserted.members.emplace_back("requires", requirements);
        }
        result = std::move(inserted);
    }
    document = std::move(result);
}

bool relationshipArraysForEngine(Value& document) {
    const auto& edges = itemsOf(document.member("edges"));
    const bool anyMember = std::any_of(edges.begin(), edges.end(), [](const Value& edge) { return !nullish(get(&edge, "arrayId")); });
    const auto* records = document.member("relationshipArrays");
    // isPackedDocument: arrays, and the sentinel or no relationship a member of one.
    if (isArray(records) && !records->items.empty() && (std::any_of(edges.begin(), edges.end(), isArraysSentinel) || !anyMember)) {
        if (std::any_of(edges.begin(), edges.end(), isArraysSentinel)) return false;
        withRelationshipArrays(document);
        return true;
    }
    if (!anyMember) return false;
    packRelationshipArrays(document);
    return true;
}

// ---- Chunked models ------------------------------------------------------------------------------------------------------------------

const std::vector<std::string>& chunkedArrayFields() {
    static const std::vector<std::string> fields{"nodes", "edges", "relationshipArrays", "subsystemDefinitions", "resultComponents"};
    return fields;
}

// The chunked model as one document, as decodeChunkedModelSection (src/projectFileForms.mjs) puts it together: the core, each chunk's
// items after its kind's, and the prelude's other requirements added to `requirements`.
Value assembledDocument(ChunkedModelReader& reader) {
    Value document;
    for (std::size_t index = 0; index < reader.chunkCount(); ++index) {
        auto parsed = jsonText::parse(reader.readChunkJson(index));
        if (index == 0) {
            if (!parsed.isObject()) throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
            document = std::move(parsed);
            continue;
        }
        if (!parsed.isArray()) throw ContainerError("CORRUPT_PAYLOAD", "The project payload is damaged.");
        const auto& kind = reader.chunkKind(index);
        auto* target = document.member(kind);
        if (!isArray(target)) {
            document.set(kind, Value::array());
            target = document.member(kind);
        }
        for (auto& item : parsed.items) target->items.push_back(std::move(item));
    }
    const auto& extra = reader.extraPreludeRequirements();
    if (!extra.empty()) {
        auto requirements = Value::array();
        std::unordered_set<std::string> seen;
        const auto add = [&](const Value& entry) {
            if (seen.insert(keyOf(&entry)).second) requirements.items.push_back(entry);
        };
        for (const auto& entry : itemsOf(document.member("requires"))) add(entry);
        for (const auto& name : extra) add(text(name));
        document.set("requires", std::move(requirements));
    }
    return document;
}

// A prepared chunked model read back in chunks: its core with its chunked lists empty, then each list a few megabytes at a time, as the
// app writes one (encodeModelSection), so no part is read as one tree.
class PreparedChunkedModelReader final : public ChunkedModelReader {
public:
    explicit PreparedChunkedModelReader(Value document) : document_(std::move(document)) {
        kinds_.push_back("core");
        spans_.push_back({0, 0});
        constexpr std::size_t chunkBytes = 8 * 1024 * 1024;
        for (const auto& field : chunkedArrayFields()) {
            const auto* items = document_.member(field);
            if (!isArray(items) || items->items.empty()) continue;
            std::size_t start = 0, bytes = 2;
            for (std::size_t index = 0; index < items->items.size(); ++index) {
                const auto length = jsonText::stringify(items->items[index]).size() + 1;
                if (index > start && bytes + length > chunkBytes) {
                    kinds_.push_back(field);
                    spans_.push_back({start, index});
                    start = index;
                    bytes = 2;
                }
                bytes += length;
            }
            kinds_.push_back(field);
            spans_.push_back({start, items->items.size()});
        }
    }

    const std::vector<std::string>& extraPreludeRequirements() const override { return none_; }
    std::size_t chunkCount() const override { return kinds_.size(); }
    const std::string& chunkKind(std::size_t index) const override { return kinds_.at(index); }
    std::string readChunkJson(std::size_t index) override {
        if (index == 0) {
            auto core = Value::object();
            for (const auto& [key, value] : document_.members) {
                const bool chunked = std::find(chunkedArrayFields().begin(), chunkedArrayFields().end(), key) != chunkedArrayFields().end() && value.isArray();
                core.members.emplace_back(key, chunked ? Value::array() : value);
            }
            return jsonText::stringify(core);
        }
        const auto& items = document_.member(kinds_.at(index))->items;
        auto part = Value::array();
        part.items.assign(items.begin() + static_cast<std::ptrdiff_t>(spans_[index].first), items.begin() + static_cast<std::ptrdiff_t>(spans_[index].second));
        return jsonText::stringify(part);
    }

private:
    Value document_;
    std::vector<std::string> kinds_;
    std::vector<std::pair<std::size_t, std::size_t>> spans_;
    std::vector<std::string> none_;
};

}  // namespace

namespace {
bool startsWith(const char* at, const char* end, std::string_view name) {
    return static_cast<std::size_t>(end - at) >= name.size() && std::memcmp(at, name.data(), name.size()) == 0;
}
}

namespace {
// Whether a name any preparation step reads starts at `name`, just after a quote.
bool preparationNameAt(const char* name, const char* end) {
    switch (*name) {
    case 's': return startsWith(name, end, "subsystem") || startsWith(name, end, "sentinel\"") || startsWith(name, end, "signal\"");
    case 'c': return startsWith(name, end, "component\"") || startsWith(name, end, "conditions\"");
    case 'd': return startsWith(name, end, "definitionKey\"");
    case 'e': return startsWith(name, end, "exposed\"") || startsWith(name, end, "edgeGroups\"");
    case 'a': return startsWith(name, end, "arrayId\"") || startsWith(name, end, "algebraic");
    case 'f': return startsWith(name, end, "found\"");
    case 'i': return startsWith(name, end, "initialValueFixed\"");
    case 'r': return startsWith(name, end, "relationshipArrays\"") || startsWith(name, end, "rootPortSignals\"");
    default: return false;
    }
}
}

PreparationNeeds preparationNeeds(std::string_view json, const DocumentStep* after) {
    // Each name a step reads before it changes anything, each a key or a value written as a string of its own (a kind, a requirement), so
    // looked for after a quote, in one pass over the text by its first letter; and an escape, which could spell one. A name found where it
    // means nothing only costs a parse. (A search for each name in turn went through the text once per name, stopping at every quote, the
    // commonest character of a model: 0.6 s for a 30 MB model of 10,000 nodes; this pass takes under 20 ms.) The step after the preparation
    // (the plugins resolved) is looked for in the same pass, a second pass costing as much again.
    const bool stepNames = after && !after->names.empty();
    if (json.find("\\u") != std::string_view::npos) return {true, stepNames};
    PreparationNeeds needs;
    // The letters a name of the preparation's or the step's starts with, so a quote followed by none (a closing quote, the commonest)
    // costs one look in a table; the step's names by their first and second letters (a loop over them at every quote cost 14 ms over a
    // 30 MB model).
    std::array<bool, 256> first{};
    std::array<bool, 256> stepFirst{};
    std::array<bool, 256> stepSecond{};
    for (const char letter : std::string_view("scdeafir")) first[static_cast<unsigned char>(letter)] = true;
    if (stepNames) {
        for (const auto& stepName : after->names) {
            if (stepName.empty()) continue;
            first[static_cast<unsigned char>(stepName[0])] = stepFirst[static_cast<unsigned char>(stepName[0])] = true;
            stepSecond[static_cast<unsigned char>(stepName.size() > 1 ? stepName[1] : '\0')] = true;
        }
    }
    const char* at = json.data();
    const char* const end = at + json.size();
    for (; at + 1 < end; ++at) {
        if (*at != '"' || !first[static_cast<unsigned char>(at[1])]) continue;
        const char* const name = at + 1;
        if (!needs.preparation && preparationNameAt(name, end)) {
            needs.preparation = true;
            if (!stepNames || needs.step) return needs;
        }
        if (!needs.step && stepFirst[static_cast<unsigned char>(name[0])] && (name + 1 == end || stepSecond[static_cast<unsigned char>(name[1])])) {
            for (const auto& stepName : after->names) {
                if (startsWith(name, end, stepName)) {
                    needs.step = true;
                    break;
                }
            }
            if (needs.step && needs.preparation) return needs;
        }
    }
    return needs;
}

bool mayNeedPreparation(std::string_view json) { return preparationNeeds(json, nullptr).preparation; }

bool prepareDocument(Value& document) {
    if (!document.isObject()) return false;
    bool changed = linkArrayLiveParameters(document);
    changed = applyRootPortSignals(document) || changed;
    changed = flattenSubsystems(document) || changed;
    changed = document.erase("edgeGroups") || changed;
    changed = markAlgebraicStates(document) || changed;
    changed = relationshipArraysForEngine(document) || changed;
    return changed;
}

std::optional<std::string> preparedModelText(std::string_view json, const DocumentStep* after) {
    const auto needs = preparationNeeds(json, after);
    const bool stepMay = needs.step;
    if (!stepMay && !needs.preparation) return std::nullopt;
    Value document;
    try {
        // The subsystem definitions (a copy of every part in a component: half a large component's text) are checked and left unread, as
        // step 3 drops them; read after all in the rare document whose steps 1 or 2 count every id it uses, or that a step after the
        // preparation may change, since it might then be written back with them.
        document = jsonText::parse(json, stepMay ? std::string_view{} : std::string_view{"subsystemDefinitions"});
        if (!stepMay && document.isObject() && document.has("subsystemDefinitions") && readsEveryId(document)) document = jsonText::parse(json);
    } catch (const std::exception&) {
        // Text JSON.parse refuses is left for the engine's own reading to refuse, as it always did.
        return std::nullopt;
    }
    bool changed = prepareDocument(document);
    if (stepMay && after->apply(document)) changed = true;
    if (!changed) return std::nullopt;
    return jsonText::stringify(document);
}

void prepareOpenedProject(OpenedProject& opened, const DocumentStep* after) {
    if (!opened.chunked) {
        if (auto prepared = preparedModelText(opened.json, after)) opened.json = std::move(*prepared);
        return;
    }
    bool may = false;
    for (std::size_t index = 0; index < opened.chunks->chunkCount() && !may; ++index) {
        const auto chunk = opened.chunks->readChunkJson(index);
        const auto needs = preparationNeeds(chunk, after);
        may = needs.preparation || needs.step;
    }
    if (!may) return;
    auto document = assembledDocument(*opened.chunks);
    bool changed = prepareDocument(document);
    if (after && after->apply(document)) changed = true;
    if (!changed) return;
    opened.chunks = std::make_unique<PreparedChunkedModelReader>(std::move(document));
}

void assembleChunkedModel(OpenedProject& opened) {
    if (!opened.chunked) return;
    opened.json = jsonText::stringify(assembledDocument(*opened.chunks));
    opened.chunks.reset();
    opened.chunked = false;
}

std::string preparedDocumentText(OpenedProject& opened) {
    // A model's text through the path a run takes (preparedModelText), so the parity test checks that path's reading too.
    if (!opened.chunked) {
        if (auto prepared = preparedModelText(opened.json)) return std::move(*prepared);
        return jsonText::stringify(jsonText::parse(opened.json));
    }
    Value document = assembledDocument(*opened.chunks);
    prepareDocument(document);
    return jsonText::stringify(document);
}

std::string preparationRefusalCode(const std::string& code) { return code == "relationshipArrayInvalid" ? "RELATIONSHIP_ARRAY_INVALID" : std::string(); }

}
