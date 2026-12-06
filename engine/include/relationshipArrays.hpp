#pragma once

// Relationship arrays (docs/relationshipArrays.md; docs/proposals/largerProjects.md, stage 1, recommendation 5): one relationship written
// once in the document's top-level `relationshipArrays`, with the pairs of nodes it joins, and a sentinel relationship first in `edges`
// that every released Konjugate refuses by name. This engine reads them: the sentinel is not a relationship, and each member is the
// relationship the array gives it, with the id the array gives it, after the model's own relationships, in the order src/relationshipArrays.mjs
// expands them, so a model with an array runs exactly as the same model with the array stored as separate relationships.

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

// Calls `visit` with each member of each array of `document`, in order, as an ordinary relationship of its own (a tree made for the
// call and dropped after it), skipping detached members and those of a node that is null in the list. Throws a CodedError
// ("relationshipArrayInvalid", naming the array) for an array that cannot be read.
void forEachArrayMember(const boost::property_tree::ptree& document, const std::function<void(const boost::property_tree::ptree&)>& visit);

// The document with its sentinels taken out of `edges` and every array's members appended to it as ordinary relationships, the arrays
// themselves removed: the model as it would be with every array stored as separate relationships. A document without arrays is left as
// it is.
void expandRelationshipArrays(boost::property_tree::ptree& document);

}  // namespace konjugate
