/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Relationship arrays (docs/relationshipArrays.md; docs/proposals/largerProjects.md, stage 1, recommendation 5): one relationship written
// once in the document's top-level `relationshipArrays`, with the pairs of nodes it joins, and a sentinel relationship first in `edges`
// that every released Konjugate refuses by name. This engine reads them: the sentinel is not a relationship, and each member is the
// relationship the array gives it, with the id the array gives it, after the model's own relationships, in the order src/relationshipArrays.mjs
// expands them, so a model with an array runs exactly as the same model with the array stored as separate relationships.

#include "projectContainer.hpp"
#include <boost/property_tree/ptree.hpp>

#include <cstdint>
#include <functional>
#include <string>

namespace konjugate {

// The feature a file with an array requires, and the value of its sentinel's `sentinel` field.
inline constexpr const char* relationshipArraysFeature = "relationshipArrays";

// Whether a relationship of `edges` is a sentinel (it has a `sentinel` field), not a relationship.
bool isSentinelRelationship(const boost::property_tree::ptree& edge);

// Whether the document has relationship arrays or a sentinel.
bool hasRelationshipArrays(const boost::property_tree::ptree& document);
bool hasRelationshipArrays(const ModelSource& source);

// Calls `visit` with each member of each array of `document`, in order, as an ordinary relationship of its own (a tree made for the
// call and dropped after it), skipping detached members and those of a node that is null in the list. Throws a CodedError
// ("relationshipArrayInvalid", naming the array) for an array that cannot be read.
void forEachArrayMember(const boost::property_tree::ptree& document, const std::function<void(const boost::property_tree::ptree&)>& visit);
void forEachArrayMember(const ModelSource& source, const std::function<void(const boost::property_tree::ptree&)>& visit);
// The same, `visit` told also which array (its place among the document's) the member is of.
void forEachArrayMemberIndexed(const boost::property_tree::ptree& document,
                               const std::function<void(const boost::property_tree::ptree&, std::size_t)>& visit);
void forEachArrayMemberIndexed(const ModelSource& source,
                               const std::function<void(const boost::property_tree::ptree&, std::size_t)>& visit);

// A member as its array gives it, before its relationship is made: its array (its place among the document's), its place in the
// pattern, its id and its two nodes.
struct ArrayMemberSlot {
    std::size_t array = 0;
    std::size_t index = 0;
    std::uint64_t id = 0;
    std::uint64_t source = 0;
    std::uint64_t target = 0;
    std::string name;
    // Whether the array gives its members values of their own (perMember.parameters), which only their relationships hold.
    bool ownValues = false;
    // Non-owning pointer to the array record, valid for the duration of the visit callback.
    const boost::property_tree::ptree* record = nullptr;
};
// The members forEachArrayMemberIndexed visits, in its order, `visit` given each one's slot and a call that makes its relationship (made
// once, on the first call, for the visit): what needs only the slot never makes the tree.
void forEachArrayMemberLazily(const boost::property_tree::ptree& document,
                              const std::function<void(const ArrayMemberSlot&, const std::function<const boost::property_tree::ptree&()>&)>& visit);
void forEachArrayMemberLazily(const ModelSource& source,
                              const std::function<void(const ArrayMemberSlot&, const std::function<const boost::property_tree::ptree&()>&)>& visit);

// Whether an array's definition gives every member the same relationship but for its ends and ids, provably: its node references are
// "source" or "target", its state references "source.x" or "target.x" (or empty, or a reset's state by its symbol), every id of its own
// "member+k" with no k twice, every reference to one "member+k" too, every other id-valued field one outside the relationship (a shared
// parameter's), and no group. What reads
// members from their array alone (validation and compiling, docs/relationshipArrays.md) does so only for such an array.
bool definitionIsUniform(const boost::property_tree::ptree& definition);

// How many places an array's members have, as its perMember columns count them (holes and detached members included): every ordered pair of
// its node list, every pair once, or its pairs. 0 for a record that names none of these.
std::size_t relationshipArrayMemberCount(const boost::property_tree::ptree& record);

// The document with its sentinels taken out of `edges` and every array's members appended to it as ordinary relationships, the arrays
// themselves removed: the model as it would be with every array stored as separate relationships. A document without arrays is left as
// it is.
void expandRelationshipArrays(boost::property_tree::ptree& document);

}  // namespace konjugate
