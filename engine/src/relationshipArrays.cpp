/* Copyright © 2026 Zenin Easa Panthakkalakath */

#include "relationshipArrays.hpp"

#include "messageArguments.hpp"

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace konjugate {
namespace {

using boost::property_tree::ptree;

// Said as the catalog says it (engine.failure.relationshipArrayInvalid); what cannot be read goes with it, for a developer, as `reason`.
[[noreturn]] void invalid(const std::string& name, const std::string& reason) {
    throw CodedError("relationshipArrayInvalid", "The relationship array \"" + name + "\" cannot be read.",
        MessageArguments().text("name", name).text("reason", reason));
}

bool isNull(const ptree& entry) {
    return entry.empty() && entry.data() == "null";
}

// A positive safe integer written as JSON, or 0.
std::uint64_t idOf(const std::string& text) {
    if (text.empty() || text.size() > 16 || text.find_first_not_of("0123456789") != std::string::npos) return 0;
    const auto id = std::stoull(text);
    return id <= 9007199254740991ULL ? id : 0;
}

bool endsWith(const std::string& text, const std::string& suffix) {
    return text.size() >= suffix.size() && text.compare(text.size() - suffix.size(), suffix.size(), suffix) == 0;
}

// One array, read: its node list (0 for a hole) or pairs, member ids, definition and columns.
struct ArrayReader {
    std::string name;
    std::string pattern;
    std::vector<std::uint64_t> list;
    std::vector<std::pair<std::uint64_t, std::uint64_t>> pairs;
    std::uint64_t first = 0;
    std::uint64_t step = 0;
    std::vector<std::uint64_t> ids;
    const ptree* definition = nullptr;
    std::vector<const ptree*> names;
    std::vector<std::pair<std::string, std::vector<const ptree*>>> parameterColumns;
    std::unordered_set<std::uint64_t> detached;
    std::size_t count = 0;

    std::uint64_t memberId(std::size_t index) const {
        return ids.empty() ? first + step * index : ids[index];
    }
};

ArrayReader readArray(const ptree& record, const std::unordered_map<std::uint64_t, std::unordered_map<std::string, std::string>>& states) {
    ArrayReader array;
    array.name = record.get<std::string>("name", record.get<std::string>("id", "?"));
    if (!idOf(record.get<std::string>("id", ""))) invalid(array.name, "its id is not a positive whole number");
    array.pattern = record.get<std::string>("members.pattern", "");
    const auto node = [&](const ptree& entry) -> std::uint64_t {
        if (isNull(entry)) return 0;
        const auto id = idOf(entry.data());
        if (!id || !states.contains(id)) invalid(array.name, "a member node is not in the model");
        return id;
    };
    if (array.pattern == "orderedPairs" || array.pattern == "unorderedPairs") {
        const auto nodes = record.get_child_optional("members.nodes.list");
        if (!nodes) invalid(array.name, "it has no node list");
        std::unordered_set<std::uint64_t> seen;
        for (const auto& entry : *nodes) {
            const auto id = node(entry.second);
            if (id && !seen.insert(id).second) invalid(array.name, "a node is listed twice");
            array.list.push_back(id);
        }
        const auto n = array.list.size();
        array.count = array.pattern == "orderedPairs" ? n * (n > 0 ? n - 1 : 0) : n * (n > 0 ? n - 1 : 0) / 2;
    } else if (array.pattern == "pairs") {
        const auto pairs = record.get_child_optional("members.pairs");
        if (!pairs) invalid(array.name, "it has no pairs");
        for (const auto& entry : *pairs) {
            if (entry.second.size() != 2) invalid(array.name, "a pair is not two nodes");
            auto at = entry.second.begin();
            const auto source = node(at->second);
            const auto target = node((++at)->second);
            if (source && source == target) invalid(array.name, "a pair joins a node to itself");
            array.pairs.emplace_back(source, target);
        }
        array.count = array.pairs.size();
    } else {
        invalid(array.name, "its pattern is not orderedPairs, unorderedPairs or pairs");
    }
    if (const auto list = record.get_child_optional("memberIds.list")) {
        for (const auto& entry : *list) {
            const auto id = idOf(entry.second.data());
            if (!id) invalid(array.name, "a member id is not a positive whole number");
            array.ids.push_back(id);
        }
        if (array.ids.size() != array.count) invalid(array.name, "it does not give every member an id");
    } else {
        array.first = idOf(record.get<std::string>("memberIds.first", ""));
        array.step = idOf(record.get<std::string>("memberIds.step", ""));
        if (!array.first || !array.step || (array.count && array.step > (9007199254740991ULL - array.first) / array.count)) {
            invalid(array.name, "its member ids are not a first and a step");
        }
    }
    array.definition = record.get_child_optional("definition").get_ptr();
    if (!array.definition || array.definition->empty()) invalid(array.name, "it has no definition");
    if (const auto names = record.get_child_optional("perMember.names")) {
        for (const auto& entry : *names) array.names.push_back(&entry.second);
        if (array.names.size() != array.count) invalid(array.name, "its names are not one for each member");
    }
    if (const auto columns = record.get_child_optional("perMember.parameters")) {
        for (const auto& [symbol, values] : *columns) {
            std::vector<const ptree*> column;
            for (const auto& entry : values) column.push_back(&entry.second);
            if (column.size() != array.count) invalid(array.name, "the values of " + symbol + " are not one for each member");
            array.parameterColumns.emplace_back(symbol, std::move(column));
        }
    }
    if (const auto detached = record.get_child_optional("detached")) {
        for (const auto& entry : *detached) array.detached.insert(idOf(entry.second.data()));
    }
    return array;
}

// The definition's values for one member: "source" and "target" in a nodeId, "source.x" and "target.x" in a stateId, "member+k" in an id
// of the member's own; everything else as it is. An array's elements are read under the key of the array.
void resolveInto(const ptree& from, ptree& to, const std::string& key, std::uint64_t member, const std::uint64_t ends[2],
                 const std::unordered_map<std::uint64_t, std::unordered_map<std::string, std::string>>& states, const std::string& arrayName) {
    if (from.empty()) {
        const auto& text = from.data();
        if (key == "nodeId" && (text == "source" || text == "target")) {
            to.data() = std::to_string(ends[text == "source" ? 0 : 1]);
        } else if (key == "stateId" && (text.rfind("source.", 0) == 0 || text.rfind("target.", 0) == 0)) {
            const auto end = ends[text[0] == 's' ? 0 : 1];
            const auto symbol = text.substr(7);
            const auto& byEnd = states.at(end);
            const auto found = byEnd.find(symbol);
            if (found == byEnd.end()) invalid(arrayName, "node " + std::to_string(end) + " has no state " + symbol);
            to.data() = found->second;
        } else if ((key == "id" || endsWith(key, "Id")) && text.rfind("member+", 0) == 0) {
            const auto offset = idOf(text.substr(7));
            if (!offset) invalid(arrayName, "\"" + text + "\" is not an id of a member's own");
            to.data() = std::to_string(member + offset);
        } else {
            to.data() = text;
        }
        return;
    }
    to.data() = from.data();
    for (const auto& [childKey, child] : from) {
        auto& made = to.push_back(std::make_pair(childKey, ptree()))->second;
        resolveInto(child, made, childKey.empty() ? key : childKey, member, ends, states, arrayName);
    }
}

}  // namespace

bool isSentinelRelationship(const ptree& edge) {
    return static_cast<bool>(edge.get_child_optional("sentinel"));
}

bool hasRelationshipArrays(const ptree& document) {
    return hasRelationshipArrays(PtreeModelSource(document));
}

bool hasRelationshipArrays(const ModelSource& source) {
    bool found = false;
    source.forEachRelationshipArray([&](const ptree&) { found = true; });
    if (found) return true;
    source.forEachEdge([&](const ptree& entry) {
        if (!found && isSentinelRelationship(entry)) found = true;
    });
    return found;
}

void forEachArrayMember(const ptree& document, const std::function<void(const ptree&)>& visit) {
    forEachArrayMember(PtreeModelSource(document), visit);
}

void forEachArrayMember(const ModelSource& source, const std::function<void(const ptree&)>& visit) {
    forEachArrayMemberIndexed(source, [&](const ptree& member, std::size_t) { visit(member); });
}

void forEachArrayMemberIndexed(const ptree& document, const std::function<void(const ptree&, std::size_t)>& visit) {
    forEachArrayMemberIndexed(PtreeModelSource(document), visit);
}

void forEachArrayMemberIndexed(const ModelSource& source, const std::function<void(const ptree&, std::size_t)>& visit) {
    forEachArrayMemberLazily(source, [&](const ArrayMemberSlot& slot, const std::function<const ptree&()>& member) { visit(member(), slot.array); });
}

void forEachArrayMemberLazily(const ptree& document, const std::function<void(const ArrayMemberSlot&, const std::function<const ptree&()>&)>& visit) {
    forEachArrayMemberLazily(PtreeModelSource(document), visit);
}

const ModelSource::NodeStatesBySymbol& ModelSource::nodeStatesBySymbol() const {
    std::call_once(statesOnce_, [&] {
        states_ = std::make_unique<NodeStatesBySymbol>();
        forEachNode([&](const ptree& node) {
            auto& bySymbol = (*states_)[idOf(node.get<std::string>("id", ""))];
            if (const auto nodeStates = node.get_child_optional("states")) {
                for (const auto& state : *nodeStates) bySymbol.emplace(state.second.get<std::string>("symbol", ""), state.second.get<std::string>("id", ""));
            }
        });
    });
    return *states_;
}

void forEachArrayMemberLazily(const ModelSource& source, const std::function<void(const ArrayMemberSlot&, const std::function<const ptree&()>&)>& visit) {
    const ModelSource::NodeStatesBySymbol* nodeStates = nullptr;
    std::size_t arrayIndex = 0;
    source.forEachRelationshipArray([&](const ptree& arrayEntry) {
        // Each node's states by symbol, for "source.x" and "target.x": read the first time an array is met, once for the source.
        if (!nodeStates) nodeStates = &source.nodeStatesBySymbol();
        const auto& states = *nodeStates;
        const auto array = readArray(arrayEntry, states);
        const auto thisArray = arrayIndex++;
        const auto& definition = *array.definition;
        const auto named = static_cast<bool>(definition.get_child_optional("name"));
        const auto groupId = definition.get_child_optional("groupId");
        // A member without a name of its own: the array's name with the places (1-based) of its two nodes in the list, "Pulses 3–17", or,
        // for a list of pairs (no node list, both places 0), its number among the members, "Pulses 3" (arrayMemberName,
        // src/relationshipArrays.mjs).
        const auto defaultName = [&](std::size_t index, std::size_t sourcePlace, std::size_t targetPlace) {
            if (!sourcePlace) return array.name + " " + std::to_string(index + 1);
            return array.name + " " + std::to_string(sourcePlace) + "\xE2\x80\x93" + std::to_string(targetPlace);
        };
        // A member's relationship: the definition with the member's id, name, ends and states, and its own values where it has them.
        const auto buildMember = [&](ptree& member, std::size_t index, std::uint64_t id, const std::uint64_t ends[2], std::size_t sourcePlace,
                                     std::size_t targetPlace) {
            member.put("id", std::to_string(id));
            if (groupId) member.put_child("groupId", *groupId);
            if (named) {
                member.put_child("name", definition.get_child("name"));
            } else if (!array.names.empty() && !isNull(*array.names[index])) {
                member.put_child("name", *array.names[index]);
            } else {
                member.put("name", defaultName(index, sourcePlace, targetPlace));
            }
            for (const auto& [key, child] : definition) {
                if (key == "name" || key == "groupId") continue;
                auto& made = member.push_back(std::make_pair(key, ptree()))->second;
                resolveInto(child, made, key, id, ends, states, array.name);
            }
            if (!array.parameterColumns.empty()) {
                if (auto parameters = member.get_child_optional("parameters")) {
                    for (auto& parameter : *parameters) {
                        const auto symbol = parameter.second.get<std::string>("symbol", "");
                        for (const auto& [columnSymbol, column] : array.parameterColumns) {
                            if (columnSymbol == symbol) parameter.second.put_child("value", *column[index]);
                        }
                    }
                }
            }
        };
        const auto emit = [&](std::size_t index, std::uint64_t sourceNode, std::uint64_t targetNode, std::size_t sourcePlace, std::size_t targetPlace) {
            const auto id = array.memberId(index);
            if (array.detached.contains(id)) return;
            const std::uint64_t ends[2] = {sourceNode, targetNode};
            std::optional<ptree> made;
            const std::function<const ptree&()> make = [&]() -> const ptree& {
                if (made) return *made;
                auto& member = made.emplace();
                buildMember(member, index, id, ends, sourcePlace, targetPlace);
                return member;
            };
            std::string name;
            if (named) name = definition.get<std::string>("name", "");
            else if (!array.names.empty() && !isNull(*array.names[index])) name = array.names[index]->data();
            else name = defaultName(index, sourcePlace, targetPlace);
            visit(ArrayMemberSlot{thisArray, index, id, sourceNode, targetNode, std::move(name), !array.parameterColumns.empty(), &arrayEntry}, make);
        };
        if (array.pattern == "pairs") {
            for (std::size_t index = 0; index < array.pairs.size(); ++index) {
                const auto [sourceNode, targetNode] = array.pairs[index];
                if (sourceNode && targetNode) emit(index, sourceNode, targetNode, 0, 0);
            }
            return;
        }
        const auto ordered = array.pattern == "orderedPairs";
        std::size_t index = 0;
        for (std::size_t i = 0; i < array.list.size(); ++i) {
            for (std::size_t j = ordered ? 0 : i + 1; j < array.list.size(); ++j) {
                if (i == j) continue;
                if (array.list[i] && array.list[j]) emit(index, array.list[i], array.list[j], i + 1, j + 1);
                ++index;
            }
        }
    });
}

bool definitionIsUniform(const ptree& definition) {
    if (definition.get_child_optional("groupId")) return false;
    std::unordered_set<std::uint64_t> offsets;
    bool uniform = true;
    const std::function<void(const ptree&, const std::string&)> walk = [&](const ptree& tree, const std::string& key) {
        if (!uniform) return;
        if (!tree.empty()) {
            for (const auto& [childKey, child] : tree) walk(child, childKey.empty() ? key : childKey);
            return;
        }
        const auto& text = tree.data();
        if (key == "nodeId") {
            if (text != "source" && text != "target") uniform = false;
        } else if (key == "stateId") {
            if (!text.empty() && text.rfind("source.", 0) != 0 && text.rfind("target.", 0) != 0) uniform = false;
        } else if (key == "sharedParameterId") {
            // A shared parameter's id: the same for every member, and outside the relationship; one made from the member's id is not.
            if (text.rfind("member+", 0) == 0) uniform = false;
        } else if (key == "id" || endsWith(key, "Id")) {
            // Its own ids each a different offset; a reference to one of them (a binding's parameterId) the same offset again.
            const auto offset = text.rfind("member+", 0) == 0 ? idOf(text.substr(7)) : 0;
            if (!offset || (key == "id" && !offsets.insert(offset).second)) uniform = false;
        }
    };
    walk(definition, "");
    return uniform;
}

std::size_t relationshipArrayMemberCount(const ptree& record) {
    const auto pattern = record.get<std::string>("members.pattern", "");
    if (pattern == "pairs") {
        const auto pairs = record.get_child_optional("members.pairs");
        return pairs ? pairs->size() : 0;
    }
    const auto nodes = record.get_child_optional("members.nodes.list");
    const std::size_t n = nodes ? nodes->size() : 0;
    if (pattern == "orderedPairs") return n * (n > 0 ? n - 1 : 0);
    if (pattern == "unorderedPairs") return n * (n > 0 ? n - 1 : 0) / 2;
    return 0;
}

void expandRelationshipArrays(ptree& document) {
    if (!hasRelationshipArrays(document)) return;
    ptree edges;
    if (const auto existing = document.get_child_optional("edges")) {
        for (const auto& entry : *existing) if (!isSentinelRelationship(entry.second)) edges.push_back(entry);
    }
    forEachArrayMember(document, [&](const ptree& member) { edges.push_back(std::make_pair(std::string(), member)); });
    document.erase("relationshipArrays");
    document.put_child("edges", edges);
}

}  // namespace konjugate
