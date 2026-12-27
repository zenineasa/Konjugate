/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Fitted versions of parts (docs/proposals/fittedParts.md). A part that is a program (a node's implementation, a node's own part or a
// relationship written as a program) may carry `fitted`: equations fitted to runs of it, in its ports' units, with the range each input
// was varied over. When `fitted.use` is "fitted", the engine reads the part as those equations and never loads the program: a node's
// own part becomes an ordinary own part, a relationship an ordinary relationship, and a node program's outputs equations of what its
// inputs are bound to, each converted between the bound unit and the port's as the program's ports are. Every method, the Jacobian
// and the stability checks then see ordinary expressions.

#include "projectContainer.hpp"

#include <boost/property_tree/ptree.hpp>

#include <memory>
#include <string>
#include <vector>

namespace konjugate {

// Whether a part's `implementation` is read as its fitted equations.
bool fittedInUse(const boost::property_tree::ptree& implementation);

// Whether any part of the document, or of the model `source` reads, is read as its fitted equations.
bool modelUsesFittedParts(const ModelSource& source);

// One varied input of a fitted part, as a run checks it against the range it was fitted over (in the port's unit): what it is bound to,
// and the conversion from the bound unit to the port's.
struct FittedRangeInput {
    std::string key;
    enum class Source { state, time, sharedParameter, ownParameter, value } source = Source::state;
    std::uint64_t stateId = 0;
    std::uint64_t parameterId = 0;
    double value = 0;
    double scale = 1;
    double offset = 0;
    double minimum = 0;
    double maximum = 0;
};

// A fitted part's range check: whose it is, what to do outside the range ("warn", "stop" or "refuse"), and its varied inputs.
struct FittedRangeCheck {
    std::uint64_t ownerId = 0;
    // "node", "part" (a node's own part, ownerId the node's) or "relationship".
    std::string ownerKind;
    std::string ownerName;
    std::uint64_t partId = 0;
    std::string policy = "warn";
    std::vector<FittedRangeInput> inputs;
    // A relationship's or own part's own parameters, by id, as the bound parameters are compiled.
    std::vector<boost::property_tree::ptree> ownParameters;
};

// A value a fitted node program in the current format sets at the start of a fresh run, as the live program sets its Update states there:
// the state, and its equation with bindings each naming the node of the state it reads.
struct FittedStartValue {
    std::uint64_t stateId = 0;
    boost::property_tree::ptree mathJson;
    boost::property_tree::ptree bindings;
    boost::property_tree::ptree parameters;
};

// The model `inner` reads, with every part whose fitted version is in use read as its equations. The nodes and relationships it gives
// are copies only where they changed; everything else is `inner`'s own.
class FittedPartsSource final : public ModelSource {
public:
    explicit FittedPartsSource(const ModelSource& inner);
    ~FittedPartsSource() override;
    const NodeStatesBySymbol& nodeStatesBySymbol() const override { return inner_.nodeStatesBySymbol(); }
    const boost::property_tree::ptree& core() const override { return inner_.core(); }
    bool hasNodesField() const override { return inner_.hasNodesField(); }
    bool hasEdgesField() const override;
    void forEachNode(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachEdge(const std::function<void(const boost::property_tree::ptree&)>& visit) const override;
    void forEachRelationshipArray(const std::function<void(const boost::property_tree::ptree&)>& visit) const override { inner_.forEachRelationshipArray(visit); }
    void forEachTree(const std::function<void(const boost::property_tree::ptree&)>& visit) const override { inner_.forEachTree(visit); }

    // Every fitted part in use, with its varied inputs, for the run to check them against their ranges.
    const std::vector<FittedRangeCheck>& rangeChecks() const;
    // The values its fitted node programs in the current format set at the start.
    const std::vector<FittedStartValue>& startValues() const;

private:
    struct Context;
    const Context& context() const;
    const ModelSource& inner_;
    mutable std::unique_ptr<Context> context_;
};

}
