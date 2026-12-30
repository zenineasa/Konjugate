/* Copyright © 2026 Zenin Easa Panthakkalakath */

#pragma once

// Conditions and found states (docs/proposals/algebraicConstraints.md, Conditions and found states): a state of kind "found" is an
// unknown with no equation and no parts, and a condition, { id, name, left, right, bindings, parameters } in a node's or a relationship's
// `conditions` list, is an equation left = right that holds at every instant. The instant system (instantSystem.hpp) keeps every residual
// on a state for bookkeeping, so each condition's residual, left - right, is kept here on a found state: the one a maximum matching of
// every residual (balances and conditions) to every unknown (found and balance states) gives it, following a balance a condition is
// matched to on to the found state that balance's own residual is matched to. Which state a residual is kept on decides nothing (the
// instant system matches again); it only gives the residual a home. Before that, the structure is checked by owner: too few conditions,
// too many, a condition that moves nothing found, a found state nothing moves, a part reaching a found state. A model without found states
// or conditions never reaches this file, so its plan is the one it had.

#include "executionPlan.hpp"

#include <boost/property_tree/ptree.hpp>
#include <functional>
#include <string>
#include <unordered_set>
#include <vector>

namespace konjugate {

class IndexReducer;

// A condition as its owner holds it, copied while the owner is compiled (a relationship array's member is made for the call).
struct PendingCondition {
    EntityId id = 0;
    std::string name;
    bool relationship = false;
    EntityId ownerId = 0;
    std::string ownerName;
    boost::property_tree::ptree tree;             // the condition as the file has it
    boost::property_tree::ptree ownerParameters;  // a relationship's parameters, which its conditions read; empty for a node
};

// Whether a node or relationship holds a condition.
bool hasConditions(const boost::property_tree::ptree& owner);
// A relationship that only holds: it has conditions and no equation, program or several equations (as a rigid rod). It adds no term.
bool relationshipHoldsOnly(const boost::property_tree::ptree& edge);
// The owner's conditions appended to `into`.
void noteConditions(std::vector<PendingCondition>& into, const boost::property_tree::ptree& owner, bool relationship);
// A condition's name as messages say it: "Coupler rod's length condition".
std::string conditionLabel(const PendingCondition& condition);
// left - right, as MathJSON (Add of the left and the right negated).
boost::property_tree::ptree conditionResidualTree(const boost::property_tree::ptree& condition);

// Builds one condition's residual as a part of `home`'s residual tasks, kept on its state `homeStateId`.
using ConditionTaskBuilder = std::function<ContributionTask(const PendingCondition& condition, const NodeExecutionPlan& home, EntityId homeStateId)>;

// Checks the structure of the found states and conditions by owner (throws ConstraintStructureError: foundStateHasParts,
// conditionMovesNothing, foundStateUnmoved, conditionsTooFew, conditionsTooMany) and keeps each condition's residual on a found state
// (plan.residualTasks, plan.conditionLabels). `plan.constraintStates` holds every found and balance state; `found` the found states' ids.
// With `reducer`, a condition reaching no found state is differentiated until it does (index reduction, stage 7) instead of refused.
void planConditions(ExecutionPlan& plan, const std::vector<PendingCondition>& conditions, const std::unordered_set<EntityId>& found,
                    const ConditionTaskBuilder& build, IndexReducer* reducer = nullptr);

}
